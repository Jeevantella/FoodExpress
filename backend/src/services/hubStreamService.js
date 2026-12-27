const hubStreams = new Map();

export function addHubStream(hubId, response) {
  const key = String(hubId);
  if (!hubStreams.has(key)) hubStreams.set(key, new Set());
  hubStreams.get(key).add(response);
  response.on('close', () => {
    const streams = hubStreams.get(key);
    streams?.delete(response);
    if (streams?.size === 0) hubStreams.delete(key);
  });
}

export function publishHubStream(hubId, event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const response of hubStreams.get(String(hubId)) || []) {
    response.write(payload);
  }
}
