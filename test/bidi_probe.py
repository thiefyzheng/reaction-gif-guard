#!/usr/bin/env python3
"""Live-verify the extension in the VNC test Firefox via WebDriver BiDi (127.0.0.1:9223).
Usage: python bidi_probe.py   (needs websockets lib; browser running with --remote-debugging-port 9223)
#!/usr/bin/env python3
"""Live-verify the extension in the VNC test Firefox via WebDriver BiDi (127.0.0.1:9223).
Usage: python bidi_probe.py   (needs websockets lib; browser running with --remote-debugging-port 9223)
#!/usr/bin/env python3
"""Live-verify the extension in the VNC test Firefox via WebDriver BiDi (127.0.0.1:9223).
Usage: python bidi_probe.py   (needs websockets lib; browser running with --remote-debugging-port 9223)
import asyncio, json
import websockets

URL = "https://www.reddit.com/r/mildlyinteresting/comments/1vgwjz5/my_tooth_paste_this_morning/"

async def main():
    async with websockets.connect("ws://127.0.0.1:9223/session", max_size=2**26) as ws:
        _mid = 0
        async def cmd(method, params=None):
            nonlocal _mid
            _mid += 1
            mid = _mid
            await ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(await ws.recv())
                if msg.get("id") == mid:
                    return msg

        r = await cmd("session.new", {"capabilities": {"alwaysMatch": {}}})
        print("session ok:", bool(r.get("result", {}).get("sessionId")), "| err:", r.get("error"))

        r = await cmd("browsingContext.getTree")
        ctxs = r["result"]["contexts"]
        def walk(cs, depth=0):
            for c in cs:
                yield depth, c
                yield from walk(c.get("children", []), depth + 1)
        allc = list(walk(ctxs))
        for d, c in allc:
            print(f"  ctx depth={d} id={c.get('context')} url={c.get('url','')[:70]}")
        target = next((c.get("context") for d, c in allc if d == 0), None)
        if not target:
            print("NO TOP-LEVEL CONTEXT"); return

        r = await cmd("browsingContext.navigate", {"context": target, "url": URL, "wait": "interactive"})
        print("navigate err:", r.get("error"), "| url:", (r.get("result") or {}).get("url", "?")[:60])
        await asyncio.sleep(12)

        scroll = "(async () => { for (let i = 0; i < 16; i++) { window.scrollBy(0, 1800); await new Promise(r => setTimeout(r, 600)); } return true; })()"
        r = await cmd("script.evaluate", {"expression": scroll, "target": {"context": target}, "awaitPromise": True, "returnByValue": True})
        await asyncio.sleep(4)

        expr = """(() => {
            const notes = document.querySelectorAll('.rbg-note').length;
            const noteTexts = Array.from(document.querySelectorAll('.rbg-note')).slice(0, 5).map(n => n.textContent);
            const players = document.querySelectorAll('shreddit-player').length;
            const gifPlayers = Array.from(document.querySelectorAll('shreddit-player'))
                .filter(e => /\\.gifv?(?:$|[?#])|giphy|tenor/i.test(e.getAttribute('src') || '')).length;
            const gifMedia = Array.from(document.querySelectorAll('img, video, source'))
                .filter(e => /\\.gifv?(?:$|[?#])|giphy|tenor/i.test((e.getAttribute('src') || '') + (e.getAttribute('srcset') || ''))).length;
            const comments = document.querySelectorAll('shreddit-comment').length;
            const rbgHandle = (typeof window.__RBG !== 'undefined') ? window.__RBG.stats() : null;
            return { notes, noteTexts, players, gifPlayers, gifMedia, comments, rbgHandle };
        })()"""
        r = await cmd("script.evaluate", {"expression": expr, "target": {"context": target}, "awaitPromise": False, "returnByValue": True})
        res = r.get("result", {})
        if res.get("type") == "exception":
            print("EVAL EXCEPTION:", json.dumps(res)[:500])
        else:
            print("PAGE STATS:", json.dumps(res.get("result", {}).get("value"), indent=1))
        try:
            await cmd("session.end")
        except Exception:
            pass

asyncio.run(main())
