export class RemoteError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function request(path, options = {}) {
  const reply = await fetch('/api/' + path, options);
  if (!reply.ok) {
    const result = await reply.json();
    throw new RemoteError(result.message, result.code, reply.status);
  }
  return reply;
}

export async function query(path, signal) {
  return (await request(path, {signal})).json();
}

export function deskRequest(scene, action, input, key) {
  return request('desk/' + scene + '/' + action, {
    headers: {'content-type': 'application/json', 'x-operation': key},
    method: 'POST',
    body: JSON.stringify(input),
  }).then(response => response.json());
}

export const soundUrl = track => 'audio/' + track.id + '/' + track.generation + '.wav';
