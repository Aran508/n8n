# Setup on Windows

Everything here is free. Do step 1 first; you can make videos before doing the rest.

## 1. Install (PowerShell)

    winget install astral-sh.uv OpenJS.NodeJS.LTS Gyan.FFmpeg Ollama.Ollama Git.Git

Close PowerShell, open it again, then in the `aimos` folder:

    uv sync --extra voice
    cd video; npm install; cd ..
    uv run aimos init
    uv run aimos setup-voice
    ollama pull qwen3:8b
    uv run aimos doctor

`doctor` lists anything still missing. The model needs about 5 GB of disk and works best with 8 GB of graphics memory;
on a slower PC choose a smaller model in `config.yaml`, or set `writer: claude_code` and use the `write-script` skill.

Try it: `uv run aimos preview samples/train-wheels.json`, then `uv run aimos run` to start the engine and dashboard.

## 2. Telegram approval

1. In Telegram, open **@BotFather**, send `/newbot`, follow the questions.
2. Put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
3. Send your new bot any message and run `uv run aimos telegram-id`. Put the number in `.env`.

## 3. YouTube research key

At console.cloud.google.com: create a project, enable **YouTube Data API v3** and **YouTube Analytics API**, create an API
key limited to the YouTube Data API, and put it in `.env` as `YOUTUBE_API_KEY`. No billing account is needed.
Then: `uv run aimos niches`

## 4. Connect YouTube

1. In the same project, set up the OAuth consent screen and add your own Google account as a test user.
2. Create an OAuth client of type **Desktop app**. Put its ID and secret in `.env`.
3. `uv run aimos connect youtube` opens Google's own sign-in page.

While the consent screen is in "Testing", Google ends the sign-in after about 7 days; you then connect again.
Uploads from a project that has not passed Google's audit stay private. Apply for the audit, and until it passes leave
`youtube.audit_passed: false`: the engine saves each day's videos in `export/` with the title, text and time for you.

## 5. Connect Instagram

1. Use a professional account linked to a Facebook Page.
2. At developers.facebook.com create an app, add the Instagram product, and put the app ID and secret in `.env`.
   Your own account can use the app in development mode.
3. `uv run aimos connect instagram`
4. In the Instagram app, turn on the AI-generated label for your profile, then run `uv run aimos label-on`.

Reels are posted at their exact time by this program, so the PC must be on and awake then. A missed Reel moves to the next slot.
YouTube videos are uploaded early and YouTube publishes them itself, so the PC may be off.

## 6. Products and the bio link

Copy `products.example.yaml` to `products.yaml`, fill it in, run `uv run aimos products`, then
`uv run aimos add-topic "How a caliper measures" --product "Digital caliper 150 mm"`.
`uv run aimos bio` builds a page you can host free on GitHub Pages, Cloudflare Pages or Netlify.

## Going live

Set `dry_run: false` in `config.yaml` when you are ready. Your approval is still needed for every video.
Run `uv run aimos backup` weekly.
