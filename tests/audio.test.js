import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {catalog, selectScene, sourceInfo, sampleRate} from '../media/sources.js';
import {readSamples, signature, wav, waveform} from '../media/wave.js';
import {ceiling, gains, programme} from '../programme/mix.js';
import {stemsAt, times} from '../programme/schedule.js';
import {loud, safe} from './harness.js';

test('each cue source provides repeatable PCM with an independently checkable header and digest', () => {
  const scene = selectScene('arch');
  const sources = catalog(scene);
  assert.deepEqual(sources.map(row => row.id), ['chime', 'wings', 'paving']);
  for (const source of sources) {
    const wave = wav(source.id);
    assert.equal(wave.subarray(0, 4).toString(), 'RIFF');
    assert.equal(wave.subarray(8, 16).toString(), 'WAVEfmt ');
    assert.equal(wave.readUInt32LE(4), wave.length - 8);
    assert.equal(wave.readUInt16LE(20), 1);
    assert.equal(wave.readUInt16LE(22), 1);
    assert.equal(wave.readUInt32LE(24), sampleRate);
    assert.equal(wave.readUInt16LE(34), 16);
    assert.equal(wave.readUInt32LE(40), 2 * source.frames);
    assert.equal(wave.readInt16LE(wave.length - 2), 0);
    const index = Math.floor(source.frames / 3);
    const pcm = readSamples(source.id);
    assert.equal(wave.readInt16LE(44 + index * 2), pcm[index]);
    assert.ok(pcm.some(sample => Math.abs(sample) > 1500));
    assert.ok(source.cues.every(mark => 0 <= mark.frame && mark.frame < source.frames));
    assert.equal(createHash('sha256').update(wave).digest('hex'), signature(source.id));
    assert.deepEqual(wav(source.id), wave);
    assert.equal(Object.hasOwn(source, 'shape'), false);
  }
  assert.notEqual(signature('wings'), signature('paving'));
  assert.equal(wav('missing'), null);
  assert.equal(sourceInfo('missing'), null);
});

test('waveform covers the first and last partial slices without fetching layout-specific PCM', () => {
  const stem = 'paving';
  const pcm = readSamples(stem);
  const slots = 79;
  const bins = waveform(stem, slots);
  assert.equal(bins.length, slots);
  for (const i of [0, 1, 37, 39, 76, 77, 78]) {
    const first = Math.floor(i * pcm.length / slots);
    const end = Math.floor((i + 1) * pcm.length / slots);
    const slice = pcm.subarray(first, end);
    assert.deepEqual(bins[i], [Math.min(0, ...slice), Math.max(0, ...slice)]);
  }
  assert.notDeepEqual(waveform(stem, 13), waveform('chime', 13));
  assert.equal(waveform('missing', 41), null);
});

test('normalization and gain staging bind distinct roles, source identity and versioned offset', () => {
  const normal = programme('arch', safe);
  const reversed = programme('arch', safe.toReversed());
  assert.equal(normal.fingerprint, reversed.fingerprint);
  assert.deepEqual(normal.tracks.map(track => track.role), ['signal', 'texture']);
  assert.equal(normal.tracks[0].digest, signature('chime'));
  assert.equal(normal.tracks[1].startFrame, 2080);
  assert.deepEqual(normal.tracks[1].cues, sourceInfo('paving').cues);
  assert.equal(normal.frames, 43200 + 2080);
  assert.ok(normal.signal.peaks.every(value => value > .1 && value < ceiling));
  assert.equal(normal.signal.firstBreach, null);
  assert.ok(normal.signal.safe);
  const changed = programme('arch', [safe[0], {...safe[1], delay: 131}]);
  assert.notEqual(normal.fingerprint, changed.fingerprint);
  assert.equal(changed.tracks[1].startFrame - normal.tracks[1].startFrame, 16);
  const equalPower = gains(60, 0);
  assert.ok(Math.abs(equalPower[0] - equalPower[1]) < .00001);
  assert.ok(Math.abs(gains(80, 100)[1] - .8) < .00001);
  assert.ok(Math.abs(gains(80, 100)[0]) < .00001);
});

test('peaks measure actual overlap and not the addition of unrelated maximum amplitudes', () => {
  const unsafe = programme('arch', loud);
  const balanced = programme('arch', [{...loud[0], level: 85}, {...loud[1], level: 85, pan: 100}]);
  assert.ok(unsafe.signal.peaks[0] > 1);
  assert.equal(unsafe.signal.peaks[1], 0);
  assert.ok(Number.isSafeInteger(unsafe.signal.firstBreach));
  assert.equal(unsafe.signal.safe, false);
  const first = unsafe.signal.firstBreach;
  const raw = unsafe.tracks.map(track => readSamples(track.id));
  const sample = frame => Math.abs((raw[0][frame] + raw[1][frame]) / 32768);
  assert.ok(sample(first) > ceiling);
  for (let previous = 0; previous < first; previous++) assert.ok(sample(previous) <= ceiling);
  assert.equal(balanced.signal.safe, true);
  assert.ok(balanced.signal.peaks[0] < ceiling);
  assert.ok(balanced.signal.peaks[1] < ceiling);
  assert.equal(balanced.signal.firstBreach, null);
});

test('invalid roles, unknown keys and nonintegral timing do not produce a candidate', () => {
  assert.throws(() => programme('absent'), {code: 'missing_scene'});
  assert.throws(() => programme('arch', []), {code: 'bad_mix'});
  assert.throws(() => programme('arch', [safe[0], null]), {code: 'wrong_source'});
  assert.throws(() => programme('arch', [{...safe[0], id: 'flute'}, safe[1]]), {code: 'wrong_source'});
  assert.throws(() => programme('arch', [safe[1], {...safe[1], id: 'wings'}]), {code: 'duplicate_role'});
  for (const bad of [{pan: 101}, {level: '62'}, {delay: -1}, {delay: 3.5}, {level: Infinity}]) {
    assert.throws(() => programme('arch', [{...safe[0], ...bad}, safe[1]]), {code: 'bad_input'});
  }
  const other = programme('turn');
  assert.deepEqual(other.tracks.map(track => track.id), ['flute', 'paving']);
});

test('programme timeline ties cue offsets to source positions on half-open boundaries', () => {
  const plan = programme('arch', safe);
  const markers = times(plan.tracks);
  assert.equal(markers.length, 10);
  assert.deepEqual(markers.slice(0, 2).map(item => [item.type, item.frame]), [['start', 0], ['cue', 0]]);
  const entries = markers.filter(item => item.lane === 1);
  assert.equal(entries[0].frame, 2080);
  assert.equal(entries.at(-1).frame, 45280);
  const middle = stemsAt(plan.tracks, 2079, 2081);
  assert.deepEqual(middle.map(unit => [unit.track.id, unit.sourceFrame, unit.cursor, unit.length]),
    [['chime', 2079, 0, 2], ['paving', 0, 1, 1]]);
  const after = stemsAt(plan.tracks, 44800, 44832);
  assert.deepEqual(after.map(unit => unit.track.id), ['paving']);
  assert.equal(after[0].sourceFrame, 42720);
  assert.deepEqual(stemsAt(plan.tracks, plan.frames, plan.frames + 1), []);
});
