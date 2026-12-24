// Pictures that move by themselves, told from their own bytes: GIF, animated
// WebP, APNG, and SVG with animation inside. The bytes come out of the browser's
// cache, so nothing is requested again. Hidden pictures and CSS backgrounds are
// included: neither a file name nor an <img> element says anything about motion.

/** GIF: one graphic control block per frame, the number of rounds in the NETSCAPE block. */
function gif(buf) {
  let frames = 0;
  let ms = 0;
  let rounds = 1;
  for (let i = 13; i < buf.length - 8; i++) {
    if (buf[i] !== 0x21) continue;
    if (buf[i + 1] === 0xf9 && buf[i + 2] === 0x04 && buf[i + 7] === 0x00) {
      frames++;
      const delay = buf.readUInt16LE(i + 4) * 10;
      ms += delay < 20 ? 100 : delay; // browsers slow a delay under 20 ms down to 100
      i += 7;
    } else if (buf[i + 1] === 0xff && buf.toString('latin1', i + 3, i + 14) === 'NETSCAPE2.0' && i + 18 <= buf.length) {
      const n = buf.readUInt16LE(i + 16);
      rounds = n === 0 ? 0 : n + 1;
      i += 18;
    }
  }
  return { frames, ms, rounds };
}

/** WebP: ANIM holds the number of rounds, every ANMF is a frame. */
function webp(buf) {
  let frames = 0;
  let ms = 0;
  let rounds = 1;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = buf.toString('latin1', at, at + 4);
    const length = buf.readUInt32LE(at + 4);
    if (id === 'ANIM' && at + 14 <= buf.length) rounds = buf.readUInt16LE(at + 12);
    if (id === 'ANMF' && at + 23 <= buf.length) {
      frames++;
      ms += buf.readUIntLE(at + 20, 3);
    }
    at += 8 + length + (length & 1);
  }
  return { frames, ms, rounds };
}

/** APNG: acTL holds frames and rounds, every fcTL the time of one frame. */
function apng(buf) {
  let frames = 0;
  let ms = 0;
  let rounds = 1;
  for (let at = 8; at + 8 <= buf.length;) {
    const length = buf.readUInt32BE(at);
    const id = buf.toString('latin1', at + 4, at + 8);
    if (id === 'IEND') break;
    if (id === 'acTL' && at + 16 <= buf.length) {
      frames = buf.readUInt32BE(at + 8);
      rounds = buf.readUInt32BE(at + 12);
    }
    if (id === 'fcTL' && at + 32 <= buf.length) {
      ms += Math.round((buf.readUInt16BE(at + 28) * 1000) / (buf.readUInt16BE(at + 30) || 100));
    }
    at += 12 + length;
  }
  return { frames, ms, rounds };
}

/** { frames, ms (one round), rounds (0 = for ever) }, or null when the picture stands still. */
export function motionOf(buf, mime = '') {
  const head = (a, b) => buf.toString('latin1', a, b);
  const read = head(0, 4) === 'GIF8' ? gif
    : head(0, 4) === 'RIFF' && head(8, 12) === 'WEBP' ? webp
      : buf[0] === 0x89 && head(1, 4) === 'PNG' ? apng : null;
  if (read) {
    const motion = read(buf);
    return motion.frames > 1 ? motion : null;
  }
  const svg = /svg/.test(mime) || /^\s*<(\?xml|svg|!--)/.test(head(0, 60));
  return svg && /<(animate|animateTransform|animateMotion)\b|@keyframes\b/.test(buf.toString('utf8'))
    ? { frames: null, ms: null, rounds: null } : null;
}

/** Every picture the page loaded: how many were read, how many could not be, and the ones that move. */
export async function movingPictures(cdp) {
  await cdp.send('Page.enable').catch(() => {});
  const { frameTree } = await cdp.send('Page.getResourceTree');
  const out = { looked: 0, unread: 0, moving: [] };
  const visit = async ({ frame, resources = [], childFrames = [] }) => {
    for (const { type, mimeType, url } of resources) {
      if (type !== 'Image' || !/gif|webp|png|svg/i.test(mimeType)) continue;
      try {
        const { content, base64Encoded } = await cdp.send('Page.getResourceContent', { frameId: frame.id, url });
        out.looked++;
        const motion = motionOf(Buffer.from(content, base64Encoded ? 'base64' : 'utf8'), mimeType);
        if (motion) out.moving.push({ url: url.slice(0, 200), type: mimeType, ...motion });
      } catch {
        out.unread++;
      }
    }
    for (const child of childFrames) await visit(child);
  };
  await visit(frameTree);
  return out;
}
