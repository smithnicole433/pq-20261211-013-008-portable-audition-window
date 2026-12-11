export function times(tracks) {
  return tracks.flatMap((track, lane) => [
    {lane, frame: track.startFrame, label: track.label + '入场', type: 'start'},
    ...track.cues.map(({frame, label}) => ({
      lane, frame: track.startFrame + frame, label: track.label + ' · ' + label, type: 'cue',
    })),
    {lane, frame: track.startFrame + track.frames, label: track.label + '停声', type: 'end'},
  ]).sort((a, b) => a.frame - b.frame || a.lane - b.lane);
}

export function stemsAt(tracks, from, until) {
  const touched = [];
  for (const track of tracks) {
    const first = Math.max(from, track.startFrame);
    const last = Math.min(until, track.startFrame + track.frames);
    if (first < last) {
      touched.push({track, sourceFrame: first - track.startFrame, cursor: first - from, length: last - first});
    }
  }
  return touched;
}
