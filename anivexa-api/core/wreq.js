const sessions = new Map();
const warmedHosts = new Map();
const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
);
let wreqUnavailable =
  process.env.BURG_DISABLE_WREQ === '1' ||
  (IS_SERVERLESS && process.env.BURG_FORCE_WREQ !== '1');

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

function raceWithTimeoutAndSignal(promise, timeoutMs, signal) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      if (signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const timer = setTimeout(() => reject(new Error('wreq timeout')), timeoutMs);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Aborted'));
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      promise.finally(() => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      });
    }),
  ]);
}

export async function wreqFetch(url, options = {}) {
  const {
    session = "default",
    browser = "chrome_149",
    os = "windows",
    warm = [],
    timeoutMs = 4200,
    ...request
  } = options;
  if (!wreqUnavailable) {
    try {
      const client = await raceWithTimeoutAndSignal(
        getSession(session, browser, os),
        Math.min(timeoutMs, 1800),
        request.signal
      );
      if (Array.isArray(warm) && warm.length > 0) {
        const now = Date.now();
        const sessPrefix = sessionKey(session, browser, os);
        const pendingWarm = warm.filter((item) => {
          const warmKey = `${sessPrefix}:${item?.url || ''}`;
          const exp = warmedHosts.get(warmKey);
          return !exp || exp <= now;
        });
        if (pendingWarm.length > 0) {
          await Promise.allSettled(
            pendingWarm.map((item) => {
              const warmKey = `${sessPrefix}:${item?.url || ''}`;
              warmedHosts.set(warmKey, now + 180_000);
              return raceWithTimeoutAndSignal(
                client.fetch(item.url, {
                  method: item.method ?? "GET",
                  headers: item.headers,
                  body: item.body,
                  redirect: item.redirect ?? "follow",
                }),
                1400,
                request.signal
              );
            })
          );
        }
      }
      return await raceWithTimeoutAndSignal(
        client.fetch(url, request),
        timeoutMs,
        request.signal
      );
    } catch {
      // Fall back to standard fetch in serverless runtimes lacking wreq native binary
    }
  }
  return fetch(url, {
    ...request,
    signal: request.signal ?? AbortSignal.timeout(timeoutMs),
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
