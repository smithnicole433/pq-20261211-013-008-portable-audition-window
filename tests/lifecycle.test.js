import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';
import {programmeDesk} from '../programme/desk.js';
import {dispatchSlip} from '../programme/report.js';
import {clock, local, loud, measured, safe, scratch} from './harness.js';

test('an unsafe mix remains audible and reviewable but its receipt cannot produce a release', t => {
  const desk = local(t);
  const unprepared = desk.desk('arch');
  assert.equal(unprepared.revision, 0);
  const configured = desk.perform('arch', 'save', 'first-save', {tracks: loud, revision: 0});
  assert.equal(configured.signal.safe, false);
  const now = desk.desk('arch');
  assert.equal(now.revision, 1);
  const receipt = desk.perform('arch', 'hear', 'first-hear', {revision: 1, ...measured(now.plan)});
  assert.ok(receipt.rehearsal.full);
  assert.ok(receipt.rehearsal.peaks[0] > 1);
  assert.throws(() => desk.perform('arch', 'issue', 'loud-issue', {revision: 1, name: '过高'}),
    {code: 'too_loud'});
  assert.equal(desk.list()[0].latest, null);
  assert.deepEqual(desk.history('arch'), []);
  const next = desk.perform('arch', 'save', 'second-save', {revision: 1, tracks: safe});
  assert.equal(next.revision, 2);
  assert.equal(next.rehearsal, null);
  assert.throws(() => desk.perform('arch', 'issue', 'safe-issue', {revision: 2, name: '还没听'}),
    {code: 'needs_audition'});
  assert.throws(() => desk.perform('arch', 'hear', 'expired-hear', {revision: 2, ...measured(now.plan)}),
    {code: 'old_mix'});
  assert.equal(desk.desk('arch').rehearsal, null);
  assert.equal(desk.desk('turn').revision, 0);
});

test('bad browser observations do not create audition proof or a reusable operation receipt', t => {
  const desk = local(t);
  const draft = desk.desk('arch');
  const original = {revision: 0, ...measured(draft.plan)};
  const invalid = [
    {full: false, fault: 'incomplete'},
    {fingerprint: 'another-mix', fault: 'old_mix'},
    {digests: original.digests.toReversed(), fault: 'wrong_media'},
    {peaks: [], fault: 'bad_peaks'},
    {peaks: [.11, .12], fault: 'mismatch'},
    {peaks: [-.4, .5], fault: 'bad_input'},
    {frames: original.frames - 1, fault: 'bad_input'},
  ];
  for (const {fault, ...changes} of invalid) {
    assert.throws(() => desk.perform('arch', 'hear', 'correctable-op', {...original, ...changes}),
      {code: fault});
    assert.equal(desk.desk('arch').rehearsal, null);
  }
  const heard = desk.perform('arch', 'hear', 'correctable-op', original);
  assert.equal(heard.reused, false);
  assert.deepEqual(heard.rehearsal.peaks, original.peaks);
  const retry = desk.perform('arch', 'hear', 'correctable-op', {...original});
  assert.deepEqual(retry, {...heard, reused: true});
  assert.throws(() => desk.perform('arch', 'hear', 'correctable-op', {...original, full: false}),
    {code: 'request_conflict'});
});

test('a signed rehearsal and its slip retain the original source after a further version and issue', t => {
  const desk = local(t);
  desk.perform('arch', 'save', 'dial-first-mix', {revision: 0, tracks: safe});
  const initial = desk.desk('arch');
  desk.perform('arch', 'hear', 'hear-safe-mix', {revision: 1, ...measured(initial.plan)});
  const one = desk.perform('arch', 'issue', 'safe-publish', {revision: 1, name: '  门楼开场  '});
  assert.equal(one.exhibition.key, 'arch-1');
  assert.equal(one.exhibition.name, '门楼开场');
  assert.equal(desk.list()[0].latest.key, 'arch-1');
  const first = desk.show('arch-1');
  const slip = dispatchSlip(first);
  assert.match(slip, /^门楼开场\n展次 arch-1 · 工作版 1/u);
  assert.match(slip, /背景声 · 巷口脚步 · paving v1/u);
  assert.match(slip, /0\.130 秒/u);
  assert.match(slip, new RegExp(first.plan.fingerprint, 'u'));
  assert.throws(() => desk.perform('arch', 'issue', 'second-same-version', {revision: 1, name: '重复'}), {code: 'already_issued'});

  desk.perform('arch', 'save', 'revised-settings', {revision: 1, tracks: [safe[0], {...safe[1], id: 'wings'}]});
  const later = desk.desk('arch');
  assert.equal(later.rehearsal, null);
  assert.notEqual(later.plan.fingerprint, first.plan.fingerprint);
  desk.perform('arch', 'hear', 'revised-hearing', {revision: 2, ...measured(later.plan)});
  const second = desk.perform('arch', 'issue', 'second-issue', {revision: 2, name: '晚场选音'});
  assert.equal(second.exhibition.key, 'arch-2');
  assert.deepEqual(desk.history('arch').map(unit => unit.name), ['晚场选音', '门楼开场']);
  assert.equal(desk.show('arch-2').plan.tracks[1].id, 'wings');
  assert.equal(desk.show('arch-1').plan.tracks[1].id, 'paving');
  assert.equal(dispatchSlip(desk.show('arch-1')), slip);
});

test('persisted transaction resumes after process restart and a later revision', async t => {
  const path = join(await scratch(t), 'programme.sqlite');
  const first = programmeDesk(path, clock());
  let receipt;
  const input = {tracks: safe, revision: 0};
  try {
    receipt = first.perform('arch', 'save', 'resume-settings', input);
    const plan = first.desk('arch').plan;
    first.perform('arch', 'hear', 'resume-hearing', {revision: 1, ...measured(plan)});
    first.perform('arch', 'issue', 'resume-release', {revision: 1, name: '试播播次'});
    first.perform('arch', 'save', 'later-settings', {revision: 1, tracks: loud});
  } finally {
    first.close();
  }
  const persisted = local(t, path);
  assert.equal(persisted.desk('arch').revision, 2);
  assert.equal(persisted.desk('arch').plan.signal.safe, false);
  const retry = persisted.perform('arch', 'save', 'resume-settings', {revision: 0, tracks: safe});
  assert.deepEqual(retry, {...receipt, reused: true});
  assert.throws(() => persisted.perform('arch', 'save', 'new-operation', input), {code: 'stale_draft'});
  assert.equal(persisted.desk('arch').revision, 2);
  const archive = persisted.show('arch-1');
  assert.equal(archive.plan.signal.safe, true);
  assert.equal(archive.plan.fingerprint, archive.rehearsal.fingerprint);
});

test('parallel desks use independent versions, scene-scoped receipts and archive numbers', t => {
  const desk = local(t);
  const one = desk.desk('arch');
  const two = desk.desk('turn');
  assert.notEqual(one.plan.fingerprint, two.plan.fingerprint);
  for (const scene of [one, two]) {
    const audited = desk.perform(scene.id, 'hear', 'parallel-hearing', {revision: 0, ...measured(scene.plan)});
    assert.equal(audited.reused, false);
    const issued = desk.perform(scene.id, 'issue', 'parallel-issue', {revision: 0, name: scene.label});
    assert.equal(issued.exhibition.key, scene.id + '-1');
  }
  assert.deepEqual(desk.list().map(scene => scene.latest.key), ['arch-1', 'turn-1']);
  assert.throws(() => desk.show('turn-2'), {code: 'missing_release'});
  assert.throws(() => desk.history('impossible'), {code: 'missing_scene'});
  assert.throws(() => desk.perform('arch', 'save', 'tiny', {revision: 0, tracks: safe}), {code: 'bad_request'});
});

test('invalid release information rolls back cleanly and keeps its previous proof', t => {
  const desk = local(t);
  const plan = desk.desk('arch').plan;
  const audition = desk.perform('arch', 'hear', 'original-hearing', {revision: 0, ...measured(plan)});
  for (const name of ['  ', '试播\n名称', '字'.repeat(65), 10]) {
    assert.throws(() => desk.perform('arch', 'issue', 'settle-name', {revision: 0, name}), {code: 'bad_input'});
    assert.deepEqual(desk.history('arch'), []);
    assert.deepEqual(desk.desk('arch').rehearsal, audition.rehearsal);
  }
  const correct = desk.perform('arch', 'issue', 'settle-name', {revision: 0, name: '周末试播'});
  assert.equal(correct.exhibition.key, 'arch-1');
  const retried = desk.perform('arch', 'issue', 'settle-name', {name: '周末试播', revision: 0});
  assert.deepEqual(retried, {...correct, reused: true});
});
