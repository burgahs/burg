const sessions = new Map();
let wreqUnavailable = false;

function sessionKey(name, browser, os) {
  return `${name}:${browser}:${os}`;
}

async function getSession(name, browser, os) {
  if (wreqUnavailable) {
    throw new Error("wreq-js disabled");
  }
  const key = sessionKey(name, browser, os);
  let current = sessions.get(key);
  if (!current) {
    current = import("wreq-js")
      .then(({ createSession }) => createSession({ browser, os }))
      .catch((error) => {
        sessions.delete(key);
        wreqUnavailable = true;
        throw error;
      });
    sessions.set(key, current);
  }
  return current;
}

export async function wreqFetch(url, options = {}) {
  const {
    session = "default",
    browser = "chrome_149",
    os = "windows",
    warm = [],
    ...request
  } = options;
  if (!wreqUnavailable) {
    try {
      const client = await getSession(session, browser, os);
      for (const item of warm) {
        await client.fetch(item.url, {
          method: item.method ?? "GET",
          headers: item.headers,
          body: item.body,
          redirect: item.redirect ?? "follow",
        }).catch(() => {});
      }
      return await client.fetch(url, request);
    } catch {
      // Fall back to standard fetch in serverless runtimes lacking wreq native binary
    }
  }
  return fetch(url, {
    ...request,
    signal: request.signal ?? AbortSignal.timeout(4500),
  });
}

export async function closeWreqSessions() {
  const active = [...sessions.values()];
  sessions.clear();
  await Promise.all(active.map(async (current) => {
    const client = await current;
    await client.close();
  }));
}
