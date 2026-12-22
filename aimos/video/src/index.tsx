import {Composition, registerRoot} from 'remotion';
import {Video} from './Video';
import type {RenderDoc} from './types';

const empty: RenderDoc = {
  width: 1080, height: 1920, fps: 30, duration: 1, channel: '', labels: [], presenter: null, mouth: [], scenes: [],
  brand: {background: '#0b1220', surface: '#16203a', accent: '#ffb020', ink: '#f2f5fa'},
};

registerRoot(() => (
  <Composition id="Video" component={Video} defaultProps={empty} width={1080} height={1920} fps={30} durationInFrames={30}
    calculateMetadata={({props}) => ({
      width: props.width, height: props.height, fps: props.fps,
      durationInFrames: Math.max(1, Math.ceil(props.duration * props.fps)),
    })} />
));
