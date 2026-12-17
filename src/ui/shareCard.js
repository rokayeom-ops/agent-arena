// Cyber Battle Result Share Card (1200x630 PNG) + Text Clipboard Export

function loadImg(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function downloadShareCard({ modeLabel, headline, subline, winnerAgent, loserAgent, stats, isTourneyChampion = false, teamAgents = null }) {
  const W = 1200, H = 630;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  // Deep cyber background gradient (Gold tint for Tournament Champion!)
  const bg = ctx.createLinearGradient(0, 0, W, H);
  if (isTourneyChampion) {
    bg.addColorStop(0, '#0a0714');
    bg.addColorStop(0.5, '#251a07');
    bg.addColorStop(1, '#1c0f32');
  } else {
    bg.addColorStop(0, '#040712');
    bg.addColorStop(0.5, '#0c183b');
    bg.addColorStop(1, '#1a103c');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle aurora radial glows
  const g1 = ctx.createRadialGradient(260, 260, 20, 260, 260, 320);
  g1.addColorStop(0, isTourneyChampion ? 'rgba(250, 204, 21, 0.34)' : 'rgba(0, 240, 255, 0.28)');
  g1.addColorStop(1, 'rgba(0, 240, 255, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  const g2 = ctx.createRadialGradient(940, 260, 20, 940, 260, 320);
  g2.addColorStop(0, isTourneyChampion ? 'rgba(249, 115, 22, 0.30)' : 'rgba(168, 85, 247, 0.28)');
  g2.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  // Cyber grid lines
  ctx.strokeStyle = isTourneyChampion ? 'rgba(250, 204, 21, 0.09)' : 'rgba(0, 240, 255, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 60) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 60) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // Outer neon frame
  ctx.strokeStyle = isTourneyChampion ? '#facc15' : '#00f0ff';
  ctx.lineWidth = isTourneyChampion ? 6 : 4;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  // Mode badge (dynamic width measured from text so long mode labels never overflow)
  const badgeText = `AGENT ARENA · ${modeLabel}`;
  ctx.font = 'bold 20px sans-serif';
  const badgeW = Math.min(W - 140, Math.max(320, Math.ceil(ctx.measureText(badgeText).width) + 40));
  ctx.fillStyle = isTourneyChampion ? 'rgba(250, 204, 21, 0.2)' : 'rgba(0, 240, 255, 0.16)';
  ctx.fillRect(60, 52, badgeW, 42);
  ctx.strokeStyle = isTourneyChampion ? '#facc15' : '#00f0ff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(60, 52, badgeW, 42);
  ctx.fillStyle = isTourneyChampion ? '#fef08a' : '#a5f3fc';
  ctx.textAlign = 'left';
  ctx.fillText(badgeText, 80, 80);

  // Optional 3vs3 team roster line on top-right
  if (Array.isArray(teamAgents) && teamAgents.length > 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`TEAM: ${teamAgents.map(a => a.name).join(' · ')}`, W - 60, 80);
    ctx.textAlign = 'left';
  }

  // Headline
  ctx.fillStyle = '#fde047';
  ctx.font = '900 60px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(headline, W / 2, 178);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 24px sans-serif';
  ctx.fillText(subline, W / 2, 222);

  // Portraits (Winner Left, VS, Loser Right)
  const [wImg, lImg] = await Promise.all([
    winnerAgent ? loadImg(winnerAgent.img) : null,
    loserAgent ? loadImg(loserAgent.img) : null
  ]);

  const drawPortrait = (img, x, y, size, borderCol, label) => {
    ctx.save();
    ctx.fillStyle = '#081022';
    ctx.fillRect(x, y, size, size);
    if (img) {
      const r = Math.max(size / img.width, size / img.height);
      const nw = img.width * r, nh = img.height * r;
      ctx.beginPath();
      ctx.rect(x, y, size, size);
      ctx.clip();
      ctx.drawImage(img, x + (size - nw) / 2, y + (size - nh) / 2, nw, nh);
    }
    ctx.restore();
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 4;
    ctx.strokeRect(x, y, size, size);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + size / 2, y + size + 32);
  };

  if (winnerAgent) drawPortrait(wImg, 180, 260, 150, '#00f0ff', `👑 ${winnerAgent.name}`);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '900 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VS', W / 2, 350);
  if (loserAgent) drawPortrait(lImg, W - 330, 260, 150, '#fb7185', loserAgent.name);

  // Stat boxes along bottom
  const boxW = 240, gap = 24;
  const startX = (W - (stats.length * boxW + (stats.length - 1) * gap)) / 2;
  stats.forEach((st, i) => {
    const bx = startX + i * (boxW + gap);
    const by = 480;
    ctx.fillStyle = 'rgba(8, 16, 36, 0.9)';
    ctx.fillRect(bx, by, boxW, 84);
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, boxW, 84);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(st.label, bx + boxW / 2, by + 30);

    ctx.fillStyle = st.color || '#ffffff';
    ctx.font = '900 26px sans-serif';
    ctx.fillText(st.value, bx + boxW / 2, by + 66);
  });

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '600 15px monospace';
  ctx.textAlign = 'right';
  ctx.fillText('https://agent-arena-yeom6.vercel.app', W - 46, H - 36);

  const filename = `agent-arena-result-${Date.now()}.png`;
  try {
    if (typeof c.toBlob === 'function') {
      await new Promise((resolve) => {
        c.toBlob((blob) => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.download = filename;
            link.href = url;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
          } else {
            const link = document.createElement('a');
            link.download = filename;
            link.href = c.toDataURL('image/png');
            link.click();
          }
          resolve();
        }, 'image/png');
      });
    } else {
      const link = document.createElement('a');
      link.download = filename;
      link.href = c.toDataURL('image/png');
      link.click();
    }
  } catch (err) {
    console.warn('Share card download failed:', err);
  }
}

export async function copyResultText({ modeLabel, headline, subline, stats }) {
  const lines = [
    `⚔️ [AGENT ARENA · ${modeLabel}]`,
    `${headline} — ${subline}`,
    stats.map(s => `${s.label}: ${s.value}`).join(' | '),
    `플레이하기: https://agent-arena-yeom6.vercel.app`
  ];
  const txt = lines.join('\n');
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  }
}
