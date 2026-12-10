<script>
    import { onMount, tick } from 'svelte';

    /**
     * @type {{
     *   portraits: { id: string, src: string, alt: string, exif: string }[],
     *   landscape: { src: string, alt: string, place: string },
     *   portrait: string,
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   email: string,
     *   concepts: { id: string, label: string, thesis: string }[]
     * }}
     */
    let { portraits = [], landscape, portrait, projects = [], bio, email, concepts = [] } = $props();

    // ------------------------------------------------------------------ world
    const DIRS = { n: 'north', s: 'south', e: 'east', w: 'west', u: 'up', d: 'down' };
    const ROOMS = {
        trailhead: {
            name: 'Trailhead',
            desc: `You are standing at a dirt trailhead above ${bio.where}. The sun is low and doing that thing where everything turns gold. A weathered wooden SIGN points in four directions. A young man with a camera is here, pretending not to watch you.`,
            exits: { n: 'ridge', e: 'darkroom', s: 'workshop', w: 'post' }
        },
        ridge: {
            name: 'The Ridge',
            desc: 'A windy ridge. Below you the valley glows. The VIEW is honestly unreasonable. A narrow game trail switchbacks UP toward the summit. The trailhead is south.',
            exits: { s: 'trailhead', u: 'summit' }
        },
        summit: {
            name: 'Summit',
            desc: 'You made it to the top. From up here you can see every version of this website that was ever imagined, laid out like little towns. There is a SUMMIT REGISTER, a metal box with a notebook in it. The only way is down.',
            exits: { d: 'ridge' }
        },
        darkroom: {
            name: 'Darkroom',
            desc: `A cramped room lit only by a red SAFELIGHT. It smells like vinegar and ambition. ${portraits.length} PRINTS hang from a clothesline, still drying. A light SWITCH is by the door. The trailhead is west.`,
            exits: { w: 'trailhead' }
        },
        workshop: {
            name: 'Workshop',
            desc: 'A workbench covered in cables, coffee rings, and three projects in various states of done: a glass TERRARIUM with a tiny tree inside, a LAPTOP that hums quietly, and a roll of BLUEPRINTS. The trailhead is north.',
            exits: { n: 'trailhead' }
        },
        post: {
            name: 'Post Office',
            desc: 'A one-room post office, the kind with brass boxes. One MAILBOX is labeled "J. WRIDE". A stack of blank LETTER paper sits on the counter next to a pen on a chain. The trailhead is east.',
            exits: { e: 'trailhead' }
        }
    };

    // ------------------------------------------------------------------ state
    let lines = $state([]); // printed output: { kind: 'text'|'cmd'|'ascii'|'link'|'title'|'rule', text, href }
    let room = $state('trailhead');
    let visited = $state(new Set(['trailhead']));
    let inv = $state(['camera']);
    let flags = $state({});
    let score = $state(0);
    let moves = $state(0);
    let input = $state('');
    let busy = $state(false);
    let flash = $state(false);
    let talkN = 0;
    let history = [];
    let hIdx = -1;
    let soundOn = $state(true);
    const MAX = 100;

    const award = (key, pts) => {
        if (flags['pts:' + key]) return '';
        flags['pts:' + key] = true;
        score += pts;
        return `  [+${pts} points]`;
    };

    // ------------------------------------------------------------------ printing (teletype)
    let paper;
    let queue = [];
    let skip = false;

    function out(text, kind = 'text', extra = {}) {
        queue.push({ text, kind, ...extra });
    }

    async function flush() {
        busy = true;
        while (queue.length) {
            const item = queue.shift();
            const line = { ...item, shown: item.kind === 'ascii' || item.kind === 'cmd' ? item.text : '' };
            lines.push(line);
            const idx = lines.length - 1;
            if (item.kind === 'ascii') {
                carriage();
                await scrollDown();
                await wait(skip ? 0 : 250);
                continue;
            }
            if (item.kind === 'cmd') {
                await scrollDown();
                continue;
            }
            const txt = item.text;
            const step = reduce() ? txt.length : 3;
            for (let i = 0; i < txt.length; i += step) {
                if (skip) {
                    lines[idx].shown = txt;
                    break;
                }
                lines[idx].shown = txt.slice(0, i + step);
                if (i % 6 === 0) clack();
                if (i % 90 === 0) await scrollDown();
                await wait(8);
            }
            lines[idx].shown = txt;
            carriage();
            await scrollDown();
        }
        skip = false;
        busy = false;
        await tick();
        inputEl?.focus({ preventScroll: true });
    }

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    async function scrollDown() {
        await tick();
        paper?.scrollTo({ top: paper.scrollHeight });
    }

    // ------------------------------------------------------------------ ascii art of real photos
    const RAMP = ' .:-=+*#%@';
    const asciiCache = new Map();
    /** knockout: treat near-black as empty paper (the portrait has a black backdrop) */
    function ascii(src, cols = 72, knockout = false) {
        if (asciiCache.has(src)) return asciiCache.get(src);
        const job = new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const rows = Math.round((img.naturalHeight / img.naturalWidth) * cols * 0.6);
                const c = document.createElement('canvas');
                c.width = cols;
                c.height = rows;
                const g = c.getContext('2d', { willReadFrequently: true });
                g.drawImage(img, 0, 0, cols, rows);
                const d = g.getImageData(0, 0, cols, rows).data;
                // normalise the tonal range so every photo uses the whole ramp
                let lo = 255;
                let hi = 0;
                const L = [];
                for (let i = 0; i < d.length; i += 4) {
                    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                    L.push(l);
                    if (knockout && (l < 14 || d[i + 3] < 128)) continue;
                    lo = Math.min(lo, l);
                    hi = Math.max(hi, l);
                }
                let s = '';
                for (let y = 0; y < rows; y++) {
                    for (let x = 0; x < cols; x++) {
                        const raw = L[y * cols + x];
                        const alpha = d[(y * cols + x) * 4 + 3];
                        const v = (raw - lo) / Math.max(1, hi - lo);
                        // dark ink on light paper: darker pixels get denser characters
                        // gentle S-curve so midtones separate
                        const t = v * v * (3 - 2 * v);
                        s += knockout && (raw < 14 || alpha < 128) ? ' ' : RAMP[Math.round((1 - t) * (RAMP.length - 1))];
                    }
                    s += '\n';
                }
                resolve(s);
            };
            img.onerror = () => resolve('[the image is too blurry to make out]');
            img.src = src;
        });
        asciiCache.set(src, job);
        return job;
    }

    // ------------------------------------------------------------------ parser
    const STOP = new Set(['the', 'a', 'an', 'at', 'to', 'on', 'in', 'into', 'with', 'my', 'some', 'of', 'around']);
    const VERB = {
        look: ['look', 'l'],
        go: ['go', 'walk', 'run', 'head', 'move', 'climb', 'hike'],
        examine: ['examine', 'x', 'inspect', 'check', 'study', 'view', 'watch', 'see'],
        take: ['take', 'get', 'grab', 'pick'],
        drop: ['drop', 'leave', 'throw'],
        inv: ['inventory', 'inv', 'i'],
        talk: ['talk', 'ask', 'chat', 'speak', 'greet', 'hello', 'hi', 'hey'],
        read: ['read'],
        use: ['use', 'open', 'turn', 'flip', 'press', 'switch', 'type', 'search', 'boot'],
        shoot: ['shoot', 'photograph', 'snap'],
        write: ['write', 'send', 'mail', 'email', 'post'],
        sign: ['sign'],
        help: ['help', 'h', '?', 'hint'],
        score: ['score'],
        map: ['map'],
        restart: ['restart', 'reset'],
        wait: ['wait', 'z', 'sit', 'rest'],
        jump: ['jump', 'leap'],
        say: ['say', 'shout', 'yell'],
        clear: ['clear', 'cls']
    };
    const verbOf = (w) => Object.keys(VERB).find((k) => VERB[k].includes(w));

    function run(raw) {
        const cmd = raw.trim();
        if (!cmd) return;
        history.unshift(cmd);
        hIdx = -1;
        out('> ' + cmd, 'cmd');
        moves += 1;
        const words = cmd
            .toLowerCase()
            .replace(/[^a-z0-9 ?]/g, ' ')
            .split(/\s+/)
            .filter((w) => w && !STOP.has(w));

        // bare directions
        const first = words[0];
        const dirKey = Object.keys(DIRS).find((k) => k === first || DIRS[k] === first);
        if (dirKey && words.length === 1) return go(dirKey);

        // "take photo", "take a picture": that's shooting, not picking up
        if ((first === 'take' || first === 'get') && /photo|picture|pic|shot/.test(words[1] ?? '')) return shoot();

        // "look at x" → examine
        let verb = verbOf(first);
        let rest = words.slice(1);
        if (verb === 'look' && rest.length) verb = 'examine';
        if (first === 'pick' && rest[0] === 'up') rest = rest.slice(1);
        if (first === 'turn' && rest[0] === 'on') rest = ['on', ...rest.slice(1)];
        const noun = rest.join(' ');

        switch (verb) {
            case 'look':
                return describe(true);
            case 'go': {
                const d = Object.keys(DIRS).find((k) => rest.includes(k) || rest.includes(DIRS[k]));
                if (d) return go(d);
                if (first === 'climb' && room === 'ridge') return go('u');
                const named = Object.entries(ROOMS[room].exits).find(([, r]) => noun && ROOMS[r].name.toLowerCase().includes(noun));
                if (named) return go(named[0]);
                return out('Go where? Try a direction, like NORTH or N.');
            }
            case 'examine':
                return examine(noun);
            case 'take':
                return take(noun);
            case 'drop':
                return out(inv.length ? `You consider dropping things, but littering at a trailhead is a crime against vibes.` : 'You have nothing to drop.');
            case 'inv':
                return out(
                    'You are carrying:\n' +
                        inv.map((i) => '  - ' + ({ camera: `a ${bio.camera} (it is wearing a ${bio.lens})`, card: 'a business card', postcard: 'a postcard' }[i] ?? i)).join('\n')
                );
            case 'talk':
                return talk(noun);
            case 'read':
                return read(noun);
            case 'use':
                return use(noun, first);
            case 'shoot':
                return shoot();
            case 'write':
                return write();
            case 'sign':
                return noun.includes('register') || noun.includes('notebook') || noun === '' ? use('register', 'sign') : out("You can't sign that.");
            case 'help':
                return help();
            case 'score':
                return out(`Score: ${score} of ${MAX}, in ${moves} moves. Rooms found: ${visited.size} of ${Object.keys(ROOMS).length}.`);
            case 'map':
                return map();
            case 'restart':
                return restart();
            case 'wait':
                return out(
                    [
                        'Time passes. The light gets a little more golden.',
                        'You wait. Somewhere, a shutter clicks.',
                        'You sit for a while. It is nice here.'
                    ][moves % 3]
                );
            case 'jump':
                return out(room === 'ridge' || room === 'summit' ? 'You look over the edge and reconsider. Photos are better taken alive.' : 'You jump in place. Jason pretends not to see.');
            case 'say':
                if (noun.includes('cheese')) return cheese();
                return out(`You say "${rest.join(' ')}" to nobody in particular. The mountains do not reply.`);
            case 'clear':
                lines = [];
                return describe(true);
        }
        if (/^(xyzzy|plugh|plover)$/.test(first)) return out('A hollow voice says "wrong game, friend."');
        if (first === 'cheese') return cheese();
        if (first === 'dance') return out('You dance. It is extremely candid. Jason misses the shot.');
        if (first === 'sing') return out('You sing a little. A marmot nearby appears to disapprove.');
        if (first === 'eat') return out("You're not hungry. You're here for the views.");
        if (first === 'quit' || first === 'exit') return out("There's no quitting. Only the concept switcher at the top of the page.");
        const huh = [
            `I don't know how to "${first}".`,
            `"${first}" isn't something I understand. Try HELP.`,
            `That's not a verb I know. Jason is still teaching me.`
        ];
        out(huh[moves % huh.length]);
    }

    function go(d) {
        const to = ROOMS[room].exits[d];
        if (!to) {
            const ways = Object.keys(ROOMS[room].exits).map((k) => DIRS[k].toUpperCase());
            return out(`You can't go ${DIRS[d]} from here. Exits: ${ways.join(', ')}.`);
        }
        room = to;
        footsteps();
        const first = !visited.has(to);
        visited = new Set([...visited, to]);
        describe(first);
        if (first) {
            const pts = award('room:' + to, to === 'summit' ? 10 : 5);
            if (pts) out(pts.trim());
        }
    }

    function describe(full) {
        const r = ROOMS[room];
        out(r.name, 'title');
        if (full) out(r.desc);
        if (room === 'trailhead') out('Jason is here, fiddling with his lens.');
        if (room === 'post' && flags.mailboxOpen && !inv.includes('postcard')) out('The mailbox is open. There is a POSTCARD inside.');
        const ways = Object.keys(r.exits).map((k) => DIRS[k].toUpperCase());
        out(`Exits: ${ways.join(', ')}.`, 'dim');
    }

    async function examine(noun) {
        const n = noun;
        if (!n) return out('Examine what?');
        if (/^(me|self|myself)$/.test(n)) return out('You look like someone who clicks on design concepts. Good taste.');
        if (/camera|lens/.test(n))
            return out(`Your camera: a ${bio.camera} with a ${bio.lens}. Jason shoots almost everything on this exact setup, usually wide open. It's pointing at your feet.`);
        if (/card/.test(n) && inv.includes('card')) return read('card');
        if (/postcard/.test(n) && inv.includes('postcard')) return read('postcard');
        if (room === 'trailhead') {
            if (/sign/.test(n)) return read('sign');
            if (/jason|man|guy|him|photographer/.test(n)) {
                out(`Jason Wride. ${bio.short} He waves.`);
                const art = await ascii(portrait, 72, true);
                out(art, 'ascii');
                return;
            }
        }
        if (room === 'ridge' && /view|valley|mountain|landscape|sky|sunset|light/.test(n)) {
            out(`${landscape.alt}. ${landscape.place}. You squint at it until it turns into characters:`);
            out(await ascii(landscape.src, 76), 'ascii');
            return;
        }
        if (room === 'summit' && /register|notebook|box|towns|website|versions/.test(n)) return use('register', 'open');
        if (room === 'darkroom') {
            if (/safelight|light/.test(n)) return out('A red bulb in a metal cage. Very moody. Do NOT flip the light switch.');
            if (/switch/.test(n)) return out('A light switch. Every instinct says leave it alone.');
            const m = n.match(/(\d+)/);
            if (/print|photo|picture|line|clothesline/.test(n) && !m) {
                const list = portraits.map((p, i) => `  ${i + 1}. ${p.alt}`).join('\n');
                return out(`${portraits.length} prints hang from the line:\n${list}\n\nTry EXAMINE PRINT 3.`);
            }
            if (m) {
                const p = portraits[+m[1] - 1];
                if (!p) return out(`There are only ${portraits.length} prints.`);
                out(`Print ${m[1]}: ${p.alt}. (${p.exif})`);
                out(await ascii(p.src, 64), 'ascii');
                const pts = award('print', 5);
                if (pts) out(pts.trim());
                return;
            }
        }
        if (room === 'workshop') {
            const proj = /terrarium|tree/.test(n) ? projects[0] : /laptop|computer|screen/.test(n) ? projects[1] : /blueprint|plans|roll/.test(n) ? projects[2] : null;
            if (proj) {
                out(`${proj.name.toUpperCase()}. ${proj.blurb}`);
                out(`Built with: ${proj.stack.join(', ')}. Status: ${proj.status}.`, 'dim');
                if (proj.href) out(`Open ${proj.name}`, 'link', { href: proj.href });
                const pts = award('proj:' + proj.id, 5);
                if (pts) out(pts.trim());
                return;
            }
            if (/bench|workbench|coffee|cables/.test(n)) return out('The workbench has seen things. Mostly coffee.');
        }
        if (room === 'post') {
            if (/mailbox|box/.test(n)) return out(flags.mailboxOpen ? (inv.includes('postcard') ? 'An empty mailbox.' : 'There is a POSTCARD inside.') : 'A small brass mailbox marked "J. WRIDE". It is closed.');
            if (/letter|paper|pen/.test(n)) return out('Blank letter paper. You could WRITE a LETTER to Jason.');
        }
        out(`You don't see any "${n}" here.`);
    }

    function take(noun) {
        if (!noun) return out('Take what?');
        if (room === 'post' && /postcard|card/.test(noun) && flags.mailboxOpen && !inv.includes('postcard')) {
            inv = [...inv, 'postcard'];
            out('Taken. It has a picture of the Oregon coast on the front.' + award('postcard', 5));
            return;
        }
        if (room === 'darkroom' && /print|photo/.test(noun)) return out("They're still wet. Jason would also be very sad.");
        if (room === 'trailhead' && /sign/.test(noun)) return out('It is firmly planted. Also, rude.');
        if (/jason/.test(noun)) return out('Jason is not an item. (He would make a decent one, though.)');
        if (/camera/.test(noun)) return out('You already have it.');
        out(`You can't take that.`);
    }

    function talk(noun) {
        if (room !== 'trailhead') return out(noun ? `There's nobody here by that name.` : 'You talk to yourself for a bit. Good conversation.');
        talkN += 1;
        if (talkN === 1) {
            out(`"Oh, hey! I'm Jason. ${bio.short} Welcome to the trailhead. Everything worth seeing is a short walk from here."`);
            return;
        }
        if (talkN === 2) {
            inv = [...inv, 'card'];
            out(`"Here, take this," he says, and hands you a BUSINESS CARD. "In case you want to say hi later."` + award('card', 10));
            return;
        }
        const tips = [
            `"The light's best up on the ridge. Go NORTH."`,
            `"The darkroom's EAST. Don't touch the light switch. I mean it."`,
            `"My projects are SOUTH in the workshop. The terrarium is my favorite."`,
            `"There's a trail UP from the ridge that I don't put on the sign."`,
            `"If you ever want to reach me, the post office is WEST."`
        ];
        out(tips[(talkN - 3) % tips.length]);
    }

    function read(noun) {
        if (/sign/.test(noun) && room === 'trailhead')
            return out('The sign reads:\n  NORTH . . . The Ridge (views)\n  EAST . . . . Darkroom (photos)\n  SOUTH . . . Workshop (projects)\n  WEST . . . . Post Office (say hi)');
        if (/card/.test(noun) && !/post/.test(noun) && inv.includes('card')) {
            out(`JASON WRIDE\nIS student · photographer · builds things\n${email}`);
            out(`Email ${email}`, 'link', { href: `mailto:${email}` });
            return;
        }
        if (/postcard/.test(noun) && inv.includes('postcard'))
            return out(`On the back, in slanted handwriting: "Wish you were here. Actually you sort of are. Thanks for poking around. - J"`);
        if (/register|notebook/.test(noun) && room === 'summit') return use('register', 'read');
        if (/blueprint/.test(noun) && room === 'workshop') return examine('blueprints');
        out(`There's nothing like that to read.`);
    }

    function use(noun, verb) {
        if (room === 'darkroom' && /switch|light|lights|on/.test(noun) && !/safe/.test(noun)) {
            flags.ruined = true;
            score = Math.max(0, score - 5);
            out('CLICK. White light floods the room. Somewhere, a whole roll of film is ruined forever. [-5 points]');
            setTimeout(() => {
                out('...just kidding. He shoots digital. You flip it back off.', 'dim');
                if (!busy) flush();
            }, 1600);
            return;
        }
        if (room === 'post' && /mailbox|box/.test(noun)) {
            flags.mailboxOpen = true;
            return out(inv.includes('postcard') ? 'The mailbox is empty now.' : 'You open the mailbox. There is a POSTCARD inside.');
        }
        if (room === 'post' && /letter|pen|paper/.test(noun)) return write();
        if (room === 'workshop' && /laptop|computer/.test(noun)) {
            out(`The laptop wakes up. A prompt blinks: "Ask anything about my messages." You type "who are you?" and it answers, entirely offline: "${projects[1].blurb}"`);
            return out('(It only knows about Jason\'s own texts, so it politely refuses to tell you anything else.)', 'dim');
        }
        if (room === 'workshop' && /terrarium|tree/.test(noun)) return examine('terrarium');
        if (room === 'workshop' && /blueprint/.test(noun)) return examine('blueprints');
        if (room === 'summit' && /register|notebook|box/.test(noun)) {
            out(`You open the summit register. Every version of this site is listed, signed by its designer:`);
            concepts.forEach((c) => out(`${c.label}: ${c.thesis}`, 'link', { href: `/concepts/${c.id}` }));
            if (verb === 'sign') out(`You add your own name at the bottom. It's official now.` + award('signed', 5));
            else out('You could SIGN it, too.', 'dim');
            return;
        }
        if (/camera/.test(noun)) return shoot();
        out(`You can't ${verb} that.`);
    }

    function shoot() {
        snap();
        flash = true;
        setTimeout(() => (flash = false), 180);
        const good = { ridge: 'A great shot. The ridge glows. That one might make it onto the site.', summit: 'A summit selfie. Wind-blown hair, very authentic.', darkroom: 'Very red. Very artsy. Mostly blurry.', workshop: 'A moody shot of the workbench. Very "building in public".', post: 'A photo of a mailbox. Bold choice.', trailhead: 'You take a photo of Jason taking a photo of you. Recursive.' };
        out(`*click* ${good[room]}` + (room === 'ridge' ? award('ridgephoto', 5) : ''));
    }

    function cheese() {
        if (room !== 'trailhead') return out('You say "cheese" to no one. It echoes off the rocks.');
        snap();
        flash = true;
        setTimeout(() => (flash = false), 180);
        out('Jason spins around and snaps a portrait of you, instantly. "Got it. That one\'s a keeper."' + award('cheese', 5));
    }

    function write() {
        if (room !== 'post') return out('You need paper and a stamp. The post office is west of the trailhead.');
        out(`You write a letter, fold it twice, and drop it in the slot marked "J. WRIDE". To send it for real:`);
        out(`Write to ${email}`, 'link', { href: `mailto:${email}?subject=Found you at the trailhead` });
        out(award('letter', 10).trim() || '(You already sent one. He will write back. Probably.)', 'dim');
    }

    function help() {
        out(
            [
                'This is a text adventure. Type what you want to do.',
                '',
                '  LOOK (L) . . . . . . . look around',
                '  N, S, E, W, UP, DOWN . walk',
                '  EXAMINE thing (X) . .  look closely',
                '  TALK TO JASON . . . .  chat',
                '  TAKE, READ, USE, OPEN  the usual',
                '  TAKE PHOTO . . . . . . use your camera',
                '  INVENTORY (I), MAP, SCORE, RESTART'
            ].join('\n')
        );
    }

    function map() {
        const v = (k, label) => (visited.has(k) ? `[${label}]` : '[  ?  ]'.padEnd(label.length + 2));
        const here = (k) => (room === k ? '*' : ' ');
        const art = [
            `                 ${visited.has('summit') ? '[SUMMIT]' + here('summit') : visited.has('ridge') ? '   ?' : ''}`,
            `                 ${visited.has('summit') || visited.has('ridge') ? '    |' : ''}`,
            `              ${v('ridge', 'RIDGE')}${here('ridge')}`,
            `                    |`,
            ` ${v('post', 'POST')}${here('post')}---${v('trailhead', 'TRAILHEAD')}${here('trailhead')}---${v('darkroom', 'DARKROOM')}${here('darkroom')}`,
            `                    |`,
            `              ${v('workshop', 'WORKSHOP')}${here('workshop')}`,
            ``,
            `   * = you are here`
        ].join('\n');
        out(art, 'ascii');
    }

    function restart() {
        room = 'trailhead';
        visited = new Set(['trailhead']);
        inv = ['camera'];
        flags = {};
        score = 0;
        moves = 0;
        talkN = 0;
        lines = [];
        intro();
    }

    function intro() {
        out('JASONWRIDE.STUDIO: AN INTERACTIVE PORTFOLIO', 'title');
        out(`Release 1 / Serial number ${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`, 'dim');
        out('Type HELP if you get stuck. Type anything if you don\'t.', 'dim');
        out('');
        describe(true);
    }

    // ------------------------------------------------------------------ input
    let inputEl;
    async function submit(e) {
        e?.preventDefault();
        if (busy) {
            skip = true;
            return;
        }
        const cmd = input;
        input = '';
        bell();
        await run(cmd);
        await flush();
    }
    function keydown(e) {
        if (busy && e.key !== 'Tab') skip = true;
        if (e.key === 'ArrowUp' && history.length) {
            hIdx = Math.min(history.length - 1, hIdx + 1);
            input = history[hIdx];
            e.preventDefault();
        } else if (e.key === 'ArrowDown') {
            hIdx = Math.max(-1, hIdx - 1);
            input = hIdx < 0 ? '' : history[hIdx];
            e.preventDefault();
        } else if (e.key.length === 1) clack();
    }
    const quick = async (c) => {
        if (busy) return;
        input = c;
        await submit();
    };

    // ------------------------------------------------------------------ sound: a teletype
    let audio;
    const ac = () => (audio ??= new (window.AudioContext || window.webkitAudioContext)());
    function noise(dur, freq, vol, type = 'bandpass', q = 1.5) {
        if (!soundOn || !interacted) return;
        const a = ac();
        const b = a.createBuffer(1, Math.max(1, a.sampleRate * dur), a.sampleRate);
        const d = b.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / d.length) * 5);
        const s = a.createBufferSource();
        s.buffer = b;
        const f = a.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        const g = a.createGain();
        g.gain.value = vol;
        s.connect(f).connect(g).connect(a.destination);
        s.start();
    }
    let interacted = false;
    const clack = () => noise(0.03, 2200 + Math.random() * 1500, 0.18);
    const carriage = () => noise(0.09, 900, 0.12, 'lowpass');
    const bell = () => {
        interacted = true;
        if (!soundOn) return;
        const a = ac();
        const o = a.createOscillator();
        const g = a.createGain();
        o.frequency.value = 2093;
        g.gain.setValueAtTime(0.04, a.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.4);
        o.connect(g).connect(a.destination);
        o.start();
        o.stop(a.currentTime + 0.45);
    };
    const footsteps = () => {
        for (let i = 0; i < 4; i++) setTimeout(() => noise(0.06, 300, 0.3, 'lowpass'), i * 160);
    };
    const snap = () => {
        noise(0.04, 4000, 0.4, 'highpass');
        setTimeout(() => noise(0.05, 2500, 0.3, 'highpass'), 70);
    };

    onMount(() => {
        intro();
        flush();
        // pre-render the first few ascii images
        ascii(portrait, 72, true);
    });
</script>

<div class="teletype" class:flash>
    <div class="paper" bind:this={paper} onclick={() => inputEl?.focus()} role="log" aria-live="polite">
        <div class="feed">
            {#each lines as l}
                {#if l.kind === 'title'}
                    <p class="title">{l.shown}</p>
                {:else if l.kind === 'cmd'}
                    <p class="cmd">{l.shown}</p>
                {:else if l.kind === 'ascii'}
                    <pre class="ascii" aria-hidden="true">{l.shown}</pre>
                {:else if l.kind === 'link'}
                    <p class="linkline">
                        {#if l.shown.length >= l.text.length}
                            <a href={l.href}>&gt;&gt; {l.text}</a>
                        {:else}
                            &gt;&gt; {l.shown}
                        {/if}
                    </p>
                {:else}
                    <p class:dim={l.kind === 'dim'}>{l.shown}</p>
                {/if}
            {/each}
            <form class="prompt" onsubmit={submit}>
                <label for="cmd" class="gt">&gt;</label>
                <input
                    id="cmd"
                    bind:this={inputEl}
                    bind:value={input}
                    onkeydown={keydown}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    aria-label="Command"
                    enterkeyhint="send"
                />
            </form>
        </div>
    </div>

    <div class="machine">
        <div class="status">
            <span>{ROOMS[room].name}</span>
            <span>Score {score}/{MAX}</span>
            <span>Moves {moves}</span>
        </div>
        <div class="keys" role="group" aria-label="Quick commands">
            {#each [['n', 'N'], ['s', 'S'], ['e', 'E'], ['w', 'W'], ['up', 'Up'], ['down', 'Dn'], ['look', 'Look'], ['inventory', 'Inv'], ['map', 'Map'], ['help', 'Help']] as [c, label]}
                <button class="key" onclick={() => quick(c)}>{label}</button>
            {/each}
            <button class="key wide" onclick={() => (soundOn = !soundOn)}>{soundOn ? 'Mute' : 'Sound'}</button>
        </div>
    </div>
</div>

<style>
    .teletype {
        height: 100dvh;
        display: grid;
        grid-template-rows: 1fr auto;
        max-width: 900px;
        margin: 0 auto;
        padding: 3.6rem 1rem 0;
    }
    .teletype.flash::after {
        content: '';
        position: fixed;
        inset: 0;
        background: #fff;
        z-index: 100;
        animation: flash 0.25s ease-out forwards;
        pointer-events: none;
    }
    @keyframes flash {
        to {
            opacity: 0;
        }
    }

    /* fanfold green-bar paper with tractor holes */
    .paper {
        --line: 1.45rem;
        overflow-y: auto;
        background:
            radial-gradient(circle at 14px 50%, #2d2a26 5px, transparent 5.5px) 0 0 / 100% var(--line) repeat-y,
            radial-gradient(circle at calc(100% - 14px) 50%, #2d2a26 5px, transparent 5.5px) 0 0 / 100% var(--line) repeat-y,
            linear-gradient(90deg, transparent 28px, rgba(0, 0, 0, 0.08) 28px 29px, transparent 29px calc(100% - 29px), rgba(0, 0, 0, 0.08) calc(100% - 29px) calc(100% - 28px), transparent calc(100% - 28px)),
            repeating-linear-gradient(transparent 0 calc(var(--line) * 3), rgba(150, 200, 150, 0.32) calc(var(--line) * 3) calc(var(--line) * 6)),
            #f6f4ea;
        background-attachment: local;
        color: #23211e;
        font: 400 15px/1.45rem 'Courier Prime', 'Courier New', monospace;
        padding: 1.45rem 46px 3rem;
        box-shadow:
            0 0 0 1px rgba(0, 0, 0, 0.15),
            0 20px 40px -20px rgba(0, 0, 0, 0.6);
        cursor: text;
        scrollbar-width: thin;
        /* ribbon ink is a little uneven */
        text-shadow: 0.3px 0.2px 0 rgba(35, 33, 30, 0.5);
    }
    .feed {
        max-width: 78ch;
    }
    .feed p {
        white-space: pre-wrap;
        min-height: var(--line);
    }
    .title {
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        margin-top: var(--line);
    }
    .cmd {
        margin-top: var(--line);
        color: #8a2a12;
        font-weight: 700;
    }
    .dim {
        opacity: 0.6;
    }
    .ascii {
        font: 700 10px/10px 'Courier Prime', 'Courier New', monospace;
        letter-spacing: 0;
        margin: calc(var(--line) / 2) 0;
        color: #2a2622;
        text-shadow: none;
        overflow-x: auto;
    }
    .linkline a {
        color: #1c3fa0;
        font-weight: 700;
        text-decoration: underline;
        text-decoration-style: wavy;
        text-underline-offset: 3px;
    }
    .linkline a:hover {
        background: #1c3fa0;
        color: #f6f4ea;
    }
    .prompt {
        display: flex;
        align-items: baseline;
        gap: 0.6ch;
        margin-top: var(--line);
    }
    .gt {
        font-weight: 700;
        color: #8a2a12;
    }
    .prompt input {
        flex: 1;
        border: 0;
        background: transparent;
        font: inherit;
        color: #8a2a12;
        font-weight: 700;
        outline: none;
        caret-color: #8a2a12;
        text-transform: uppercase;
        min-width: 0;
    }

    /* the teletype housing */
    .machine {
        background: linear-gradient(#c9c2ae, #a9a28f);
        border-radius: 16px 16px 0 0;
        padding: 0.7rem 1rem 1rem;
        margin: 0 -0.6rem;
        box-shadow:
            inset 0 2px 0 rgba(255, 255, 255, 0.5),
            0 -6px 14px rgba(0, 0, 0, 0.25);
        position: relative;
    }
    .machine::before {
        /* the platen roller the paper comes out of */
        content: '';
        position: absolute;
        left: 4%;
        right: 4%;
        top: -10px;
        height: 14px;
        border-radius: 7px;
        background: linear-gradient(#3a3733, #141311 60%, #2c2925);
    }
    .status {
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        font: 700 0.78rem 'Courier Prime', monospace;
        color: #3b382f;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        padding: 0.3rem 0.2rem 0.6rem;
    }
    .keys {
        display: grid;
        grid-template-columns: repeat(11, minmax(0, 50px));
        justify-content: center;
        gap: 10px;
    }
    .key {
        aspect-ratio: 1;
        border-radius: 50%;
        border: 0;
        background: radial-gradient(circle at 40% 30%, #4a4741, #1d1c1a);
        color: #efe9d6;
        font: 700 0.7rem 'Courier Prime', monospace;
        box-shadow:
            0 3px 0 #0b0b0a,
            0 0 0 3px #8d8673;
        cursor: pointer;
        min-width: 0;
    }
    .key:active {
        transform: translateY(2px);
        box-shadow:
            0 1px 0 #0b0b0a,
            0 0 0 3px #8d8673;
    }
    .key:focus-visible {
        outline: 2px solid #8a2a12;
        outline-offset: 4px;
    }
    @media (max-width: 640px) {
        .paper {
            padding: 1.45rem 36px 3rem;
            font-size: 13.5px;
        }
        .keys {
            grid-template-columns: repeat(6, 1fr);
            gap: 6px;
        }
        .key {
            aspect-ratio: auto;
            border-radius: 8px;
            padding: 0.55rem 0;
        }
        .ascii {
            font-size: 6px;
            line-height: 6px;
        }
    }
</style>
