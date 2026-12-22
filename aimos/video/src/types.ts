// Mirrors aimos/schema.py. Python validates every document before it reaches this renderer.
export type Anim =
  | {type: 'spin'; rpm: number}
  | {type: 'move'; dx: number; dy: number}
  | {type: 'swing'; dx: number; dy: number; hz: number}
  | {type: 'pulse'; hz: number}
  | {type: 'stretch'; sy: number};

export type Tone = 'metal' | 'dark' | 'accent' | 'hot' | 'cool' | 'good' | 'muted' | 'ink';

type Common = {at?: number; anim?: Anim | null; tone?: Tone};
export type Shape = Common &
  (
    | {kind: 'rect'; x: number; y: number; w: number; h: number; r?: number; hatch?: boolean}
    | {kind: 'circle'; x: number; y: number; radius: number; hatch?: boolean; hollow?: boolean}
    | {kind: 'poly'; points: [number, number][]; hatch?: boolean}
    | {kind: 'line'; points: [number, number][]; dashed?: boolean; width?: number}
    | {kind: 'arrow'; from: [number, number]; to: [number, number]}
    | {kind: 'label'; x: number; y: number; text: string; to?: [number, number] | null; size?: number}
    | {kind: 'gear'; x: number; y: number; radius: number; teeth: number}
    | {kind: 'disc'; x: number; y: number; radius: number; holes: number}
    | {kind: 'spring'; x: number; y: number; h: number; w: number; coils: number}
    | {kind: 'bolt'; x: number; y: number; h: number; w: number}
    | {kind: 'flow'; points: [number, number][]; count: number}
  );

export type Visual =
  | {type: 'hook'; text: string; shapes: Shape[]}
  | {type: 'diagram'; title: string; shapes: Shape[]}
  | {type: 'compare'; title: string; left: {label: string; shapes: Shape[]}; right: {label: string; shapes: Shape[]}}
  | {type: 'number'; value: string; caption: string}
  | {type: 'graph'; title: string; x_label: string; y_label: string; points: [number, number][]; marker?: {index: number; text: string} | null}
  | {type: 'presenter'; mood: 'hello' | 'explain' | 'bye'; text: string}
  | {type: 'footage'; src: string | null; text: string; start: number};

export type Word = {text: string; start: number; end: number};
export type TimedScene = {start: number; end: number; visual: Visual; words: Word[]};
export type RenderDoc = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  channel: string;
  brand: {background: string; surface: string; accent: string; ink: string};
  labels: string[];
  presenter: {name: string; skin: string; hair: string; shirt: string} | null;
  mouth: number[];
  scenes: TimedScene[];
};
