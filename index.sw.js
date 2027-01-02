// The service worker of the installed app. A file with a version in its address (?v=) never changes: it is loaded once and
// kept. Everything else is asked for anew, and the kept copy is only for when there is no network.
// The page itself waits under another name until its game has started once, so that an update that breaks off half way
// leaves the old version playable.
const HERE = self.registration.scope;
const STORE = 'darkmoon ' + HERE;
const PAGE = HERE + 'kept-page';
const NEXT = HERE + 'next-page';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function keep(key, answer) {
	try {
		await (await caches.open(STORE)).put(key, answer);
	} catch (err) {
		console.warn('not kept:', key, err);  // no room: the game plays all the same
	}
}

function soon(asked, ms) {
	return Promise.race([asked, new Promise((_, no) => setTimeout(() => no(new Error('no answer')), ms))]);
}

self.addEventListener('fetch', (e) => {
	const url = new URL(e.request.url);
	if (e.request.method !== 'GET' || !url.href.startsWith(HERE) || e.request.headers.has('range')) {
		return;
	}
	const page = e.request.mode === 'navigate';
	const fixed = !page && url.searchParams.has('v');
	e.respondWith((async () => {
		const store = await caches.open(STORE);
		if (fixed) {
			const kept = await store.match(url.href);
			if (kept) {
				return kept;
			}
		}
		const old = fixed ? null : await store.match(page ? PAGE : url.href);
		try {
			const asked = fetch(page ? url.href : e.request, fixed ? {} : { cache: 'no-cache' });
			const answer = old ? await soon(asked, 5000) : await asked;
			if (answer.ok && answer.status === 200) {
				e.waitUntil(keep(page ? NEXT : url.href, answer.clone()));
			} else if (old) {
				return old;
			}
			return answer;
		} catch (err) {
			if (old) {
				return old;
			}
			throw err;
		}
	})());
});

self.addEventListener('message', (e) => {
	const v = e.data && e.data.started;
	if (!v) {
		return;
	}
	e.waitUntil((async () => {
		const store = await caches.open(STORE);
		let next = await store.match(NEXT);
		if (!next && !await store.match(PAGE)) {
			next = await fetch(HERE, { cache: 'no-cache' });  // the very first start: the page was there before this worker
		}
		const text = next && next.ok ? await next.clone().text() : '';
		if (text.includes('?v=' + v)) {
			for (const [, name] of text.matchAll(/(?:src|href)="(index\.[^"]+)"/g)) {
				if (!await store.match(HERE + name)) {
					await store.add(HERE + name);
				}
			}
			await store.put(PAGE, next);
			await store.delete(NEXT);
		}
		for (const r of await store.keys()) {
			const old = new URL(r.url).searchParams.get('v');
			if (old && old !== v) {
				await store.delete(r);
			}
		}
	})());
});
