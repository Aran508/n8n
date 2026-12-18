"""Export htdemucs to ONNX for in-browser separation (onnxruntime-web).

The network part of HTDemucs is exported; the STFT / inverse STFT around it are
done by the app (desktop/src/ai/demucsDsp.ts), because ONNX has no portable
complex STFT. The graph takes one fixed 7.8 s segment:

    inputs:  mix  float32 (1, 2, 343980)        time-domain stereo at 44.1 kHz
             spec float32 (1, 4, 2048, 336)     STFT of mix, complex-as-channels
                                                 (ch0 re, ch0 im, ch1 re, ch1 im)
    outputs: spec_out float32 (1, 4, 4, 2048, 336)  per-source complex spectrogram
             time_out float32 (1, 4, 2, 343980)     per-source time branch

    stem = time_out + iSTFT(spec_out)

Weights are stored as float16 and cast to float32 inside the graph, halving
the download. The model file is written as base64 JSON parts (`htdemucs-N.json`)
plus `manifest.json`, because the hosted viewer serves only known file types. `--check` compares against PyTorch.

    python -m sri_ai.export_onnx --out ../desktop/public/models/htdemucs --check
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

from .models import HTDEMUCS


class HTDemucsCore(nn.Module):
    """HTDemucs.forward without _spec/_mask/_ispec (same maths, lines kept in order)."""

    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, mix, mag):
        m = self.m
        x = mag
        B, C, Fq, T = x.shape
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)
        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)
        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)
        if m.crosstransformer:
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = m.channel_upsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = m.channel_downsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = m.channel_downsampler_t(xt)
        for idx, decode in enumerate(m.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = m.depth - len(m.tdecoder)
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)
        S = len(m.sources)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]
        xt = xt.view(B, S, -1, mix.shape[-1])
        xt = xt * stdt[:, None] + meant[:, None]
        return x, xt


def reference_parts(m, mix: torch.Tensor):
    """(mag input, full PyTorch output) for one segment, using demucs' own _spec/_mask/_ispec."""
    z = m._spec(mix)
    mag = m._magnitude(z)
    with torch.no_grad():
        full = m(mix)
    return mag, full


def to_fp16_weights(src: Path, dst: Path) -> None:
    """Store large float32 initializers as float16 and add a Cast back to float32."""
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    model = onnx.load(str(src))
    g = model.graph
    new_inits, casts = [], []
    for init in g.initializer:
        if init.data_type == TensorProto.FLOAT and int(np.prod(init.dims)) >= 1024:
            arr = numpy_helper.to_array(init).astype(np.float16)
            name16 = init.name + "__fp16"
            new_inits.append(numpy_helper.from_array(arr, name16))
            casts.append(helper.make_node("Cast", [name16], [init.name], to=TensorProto.FLOAT, name=init.name + "__cast"))
        else:
            new_inits.append(init)
    del g.initializer[:]
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(casts + nodes)
    onnx.save(model, str(dst))


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--check", action="store_true")
    p.add_argument("--part-mb", type=int, default=18,
                   help="split the model into parts of this many raw MiB (base64 adds a third; hosting allows 32 MiB a file)")
    args = p.parse_args()
    from demucs.pretrained import get_model

    bag = get_model(HTDEMUCS.id)
    m = bag.models[0].eval()
    L = int(m.segment * m.samplerate)
    torch.manual_seed(0)
    mix = torch.randn(1, 2, L) * 0.1
    mag, full = reference_parts(m, mix)
    core = HTDemucsCore(m).eval()
    torch.backends.mha.set_fastpath_enabled(False)  # the fused attention kernel has no ONNX form
    args.out.mkdir(parents=True, exist_ok=True)
    tmp32 = args.out / "htdemucs.fp32.onnx"
    with torch.no_grad():
        torch.onnx.export(core, (mix, mag), str(tmp32), input_names=["mix", "spec"], output_names=["spec_out", "time_out"],
                          opset_version=17, do_constant_folding=True, dynamo=False)
    final = args.out / "htdemucs.onnx"
    to_fp16_weights(tmp32, final)

    if args.check:
        import onnxruntime as ort

        def sdr(ref, est):
            return 10 * np.log10(np.sum(ref ** 2) / np.sum((ref - est) ** 2))

        for path in (tmp32, final):
            sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
            spec_out, time_out = sess.run(None, {"mix": mix.numpy(), "spec": mag.numpy()})
            zout = m._mask(None, torch.from_numpy(spec_out))
            y = torch.from_numpy(time_out) + m._ispec(zout, L)
            print(path.name, "SDR vs PyTorch:", {s: round(float(sdr(full[0, i].numpy(), y[0, i].numpy())), 1) for i, s in enumerate(m.sources)})
    tmp32.unlink()

    data = final.read_bytes()
    size = args.part_mb * 1024 * 1024
    parts = []
    for i in range(0, len(data), size):
        chunk = data[i:i + size]
        name = f"htdemucs-{len(parts)}.json"
        digest = hashlib.sha256(chunk).hexdigest()
        # JSON with base64: the hosted viewer serves only known file types, and JSON is one of them.
        (args.out / name).write_text(json.dumps({"part": len(parts), "bytes": len(chunk), "sha256": digest,
                                                 "base64": base64.b64encode(chunk).decode("ascii")}))
        parts.append({"file": name, "bytes": len(chunk), "sha256": digest})
    final.unlink()
    manifest = {
        "model": HTDEMUCS.id,
        "model_version": HTDEMUCS.version,
        "sources": list(m.sources),
        "sample_rate": m.samplerate,
        "segment_samples": L,
        "nfft": m.nfft,
        "hop": m.hop_length,
        "frames": int(np.ceil(L / m.hop_length)),
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "parts": parts,
        "weights": "float16 (cast to float32 in the graph)",
        "licence": {"code": HTDEMUCS.code_licence, "weights": HTDEMUCS.weights_licence, "commercial_ok": HTDEMUCS.commercial_ok},
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2))
    print("wrote", args.out, f"{len(data) / 1e6:.1f} MB in {len(parts)} parts")


if __name__ == "__main__":
    main()
