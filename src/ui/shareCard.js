// Cyber Battle Result Share Card (1200x630 PNG) + Web Share API + Text Clipboard Export
import { TYPES } from '../data/types.js';

const FONT_STACK = "'Pretendard', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

function loadImg(src) {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const raw = String(text ?? '').trim();
  if (!raw) return 0;

  const words = raw.split(/\s+/);
  const lines = [];
  let current = '';

  const pushWrappedToken = (token) => {
    for (const ch of token) {
      const next = current + ch;
      if (current && ctx.measureText(next).width > maxWidth) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
  };

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else if (!current) {
      pushWrappedToken(word);
    } else {
      lines.push(current);
      current = '';
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        pushWrappedToken(word);
      }
    }
  }
  if (current) lines.push(current);

  const clamped = lines.slice(0, Math.max(1, maxLines));
  if (lines.length > maxLines) {
    let last = clamped[clamped.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    clamped[clamped.length - 1] = `${last}…`;
  }

  clamped.forEach((line, idx) => {
    ctx.fillText(line, x, y + idx * lineHeight);
  });
  return clamped.length;
}

export function fillTextFit(ctx, text, x, y, maxWidth, baseFont, minSize = 12) {
  const str = String(text ?? '');
  if (!str) return;
  const match = baseFont.match(/(\d+(?:\.\d+)?)px/);
  let size = match ? parseFloat(match[1]) : 20;
  const makeFont = (s) => (match ? baseFont.replace(/\d+(?:\.\d+)?px/, `${s}px`) : baseFont);

  ctx.font = makeFont(size);
  while (size > minSize && ctx.measureText(str).width > maxWidth) {
    size = Math.max(minSize, size - 1);
    ctx.font = makeFont(size);
  }

  let out = str;
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    out = `${out}…`;
  }
  ctx.fillText(out, x, y, maxWidth);
}

function drawMonogramFallback(ctx, agent, x, y, size) {
  const typeInfo = TYPES[agent?.type] || TYPES.CLOUD;
  const accent = typeInfo?.color || '#00f0ff';
  const glow = typeInfo?.glow || '#a5f3fc';

  const grad = ctx.createRadialGradient(
    x + size * 0.5, y + size * 0.42, size * 0.08,
    x + size * 0.5, y + size * 0.5, size * 0.72
  );
  grad.addColorStop(0, `${accent}55`);
  grad.addColorStop(1, '#071022');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, size, size);

  // Crisp cyber ring emblem
  ctx.strokeStyle = `${accent}99`;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size * 0.36, 0, Math.PI * 2);
  ctx.stroke();

  // Monogram initials
  const enParts = String(agent?.en || agent?.name || 'AI').trim().split(/\s+/);
  const initials = enParts.length >= 2
    ? `${enParts[0][0]}${enParts[1][0]}`.toUpperCase()
    : String(agent?.en || agent?.name || 'AI').slice(0, 2).toUpperCase();

  ctx.fillStyle = glow;
  ctx.font = `900 ${Math.round(size * 0.34)}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, x + size / 2, y + size * 0.48);

  // Subtle agent code tag
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `700 ${Math.round(size * 0.11)}px ${FONT_STACK}`;
  ctx.fillText(typeInfo?.en || 'AGENT', x + size / 2, y + size * 0.76);
  ctx.textBaseline = 'alphabetic';
}

function normalizePluginChip(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const text = entry.trim();
    if (!text) return null;
    return { text, color: '#38bdf8', glow: '#e0f2fe' };
  }
  if (typeof entry !== 'object') return null;
  const icon = entry.icon ? String(entry.icon).trim() : '';
  const rawLabel = entry.name
    ? String(entry.name).trim()
    : entry.badge
      ? String(entry.badge).trim()
      : '';
  let text = '';
  if (rawLabel) {
    text = icon && !rawLabel.startsWith(icon) ? `${icon} ${rawLabel}` : rawLabel;
  } else if (icon) {
    text = icon;
  }
  if (!text) return null;
  const color = typeof entry.color === 'string' && entry.color.trim() ? entry.color.trim() : '#38bdf8';
  const glow = typeof entry.glow === 'string' && entry.glow.trim() ? entry.glow.trim() : '#f8fafc';
  return { text, color, glow };
}

function hexWithAlpha(color, alphaHex, fallbackRgba) {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alphaHex}` : fallbackRgba;
}

export async function downloadShareCard({
  modeLabel,
  headline,
  subline,
  winnerAgent,
  loserAgent,
  stats = [],
  isTourneyChampion = false,
  teamAgents = null,
  activeSynergies = null,
  installedPlugins = null
}) {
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

  // Mode badge (dynamic width clamped so top-right team roster never collides)
  const hasTeam = Array.isArray(teamAgents) && teamAgents.length > 0;
  const badgeText = `AGENT ARENA · ${modeLabel}`;
  const badgeFont = `700 20px ${FONT_STACK}`;
  ctx.font = badgeFont;
  const maxBadgeW = hasTeam ? 540 : W - 140;
  const measuredBadge = Math.ceil(ctx.measureText(badgeText).width) + 40;
  const badgeW = Math.min(maxBadgeW, Math.max(300, measuredBadge));
  ctx.fillStyle = isTourneyChampion ? 'rgba(250, 204, 21, 0.2)' : 'rgba(0, 240, 255, 0.16)';
  ctx.fillRect(60, 52, badgeW, 42);
  ctx.strokeStyle = isTourneyChampion ? '#facc15' : '#00f0ff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(60, 52, badgeW, 42);
  ctx.fillStyle = isTourneyChampion ? '#fef08a' : '#a5f3fc';
  ctx.textAlign = 'left';
  fillTextFit(ctx, badgeText, 80, 80, badgeW - 36, badgeFont, 14);

  // Optional 3vs3 team roster line on top-right (collision-guarded against badge!)
  if (hasTeam) {
    const teamText = `TEAM: ${teamAgents.map(a => a.name).join(' · ')}`;
    const availRightW = (W - 60) - (60 + badgeW + 24);
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'right';
    if (availRightW >= 180) {
      fillTextFit(ctx, teamText, W - 60, 80, availRightW, `700 16px ${FONT_STACK}`, 12);
    } else {
      fillTextFit(ctx, teamText, W - 60, 114, W - 120, `700 15px ${FONT_STACK}`, 12);
    }
    ctx.textAlign = 'left';
  }

  // Headline (auto-fit width)
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'center';
  fillTextFit(ctx, headline, W / 2, 168, W - 140, `900 58px ${FONT_STACK}`, 34);

  // Subline (wrapped cleanly up to 2 lines so long tournament strings never overflow)
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 22px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  const subLines = wrapText(ctx, subline, W / 2, 206, W - 150, 28, 2);

  // Portraits (Winner Left, VS, Loser Right)
  const [wImg, lImg] = await Promise.all([
    winnerAgent ? loadImg(winnerAgent.img) : null,
    loserAgent ? loadImg(loserAgent.img) : null
  ]);

  const synergiesList = Array.isArray(activeSynergies)
    ? activeSynergies.filter(Boolean).slice(0, 4)
    : [];
  const pluginsList = Array.isArray(installedPlugins)
    ? installedPlugins.map(normalizePluginChip).filter(Boolean).slice(0, 4)
    : [];
  const hasSynergies = synergiesList.length > 0;
  const hasPlugins = pluginsList.length > 0;
  const portraitSize = hasSynergies && hasPlugins
    ? (subLines > 1 ? 114 : 118)
    : (hasSynergies || hasPlugins)
      ? 132
      : 148;
  const portraitY = hasSynergies && hasPlugins
    ? (subLines > 1 ? 242 : 236)
    : (subLines > 1 ? 250 : 244) + ((hasSynergies || hasPlugins) ? 0 : 12);
  const portraitNameOffset = hasSynergies && hasPlugins ? 24 : 28;

  const drawPortrait = (agent, img, x, y, size, borderCol, label, isLoser = false) => {
    ctx.save();
    ctx.fillStyle = '#081022';
    ctx.fillRect(x, y, size, size);
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.clip();

    if (img) {
      if (isLoser) {
        ctx.filter = 'grayscale(100%) contrast(1.08) brightness(0.75)';
      }
      const r = Math.max(size / img.width, size / img.height);
      const nw = img.width * r;
      const nh = img.height * r;
      // Top-biased cover crop so character faces are framed cleanly
      ctx.drawImage(img, x + (size - nw) / 2, y + (size - nh) * 0.25, nw, nh);
      ctx.filter = 'none';
    } else {
      if (isLoser) ctx.filter = 'grayscale(100%) brightness(0.75)';
      drawMonogramFallback(ctx, agent, x, y, size);
      ctx.filter = 'none';
    }

    if (isLoser) {
      // Dark red desaturation veil + cyber scanlines
      ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
      ctx.fillRect(x, y, size, size);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      for (let sy = y + 3; sy < y + size; sy += 6) {
        ctx.fillRect(x, sy, size, 2);
      }

      // Red KO scanline ribbon badge
      const ribbonH = 34;
      const ribbonY = y + size - ribbonH - 10;
      ctx.fillStyle = 'rgba(127, 29, 29, 0.90)';
      ctx.fillRect(x + 8, ribbonY, size - 16, ribbonH);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 8, ribbonY, size - 16, ribbonH);
      ctx.fillStyle = 'rgba(254, 202, 202, 0.16)';
      for (let ry = ribbonY + 4; ry < ribbonY + ribbonH; ry += 5) {
        ctx.fillRect(x + 9, ry, size - 18, 1);
      }
      ctx.fillStyle = '#fecaca';
      ctx.font = `900 20px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('K.O.', x + size / 2, ribbonY + ribbonH / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();

    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 4;
    ctx.strokeRect(x, y, size, size);

    ctx.fillStyle = isLoser ? '#cbd5e1' : '#f8fafc';
    ctx.textAlign = 'center';
    fillTextFit(ctx, label, x + size / 2, y + size + portraitNameOffset, 280, `700 ${hasSynergies && hasPlugins ? 20 : 22}px ${FONT_STACK}`, 14);
  };

  if (winnerAgent) {
    drawPortrait(winnerAgent, wImg, 190, portraitY, portraitSize, '#00f0ff', `👑 ${winnerAgent.name}`, false);
  }
  ctx.fillStyle = '#fbbf24';
  ctx.font = `900 44px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.fillText('VS', W / 2, portraitY + Math.round(portraitSize * 0.58));
  if (loserAgent) {
    drawPortrait(loserAgent, lImg, W - 190 - portraitSize, portraitY, portraitSize, '#fb7185', loserAgent.name, true);
  }

  // Optional active 3vs3 synergy pills row
  if (hasSynergies) {
    const pillY = portraitY + portraitSize + (hasPlugins ? 36 : 40);
    const pillH = hasPlugins ? 26 : 28;
    const pillGap = 12;
    ctx.font = `700 14px ${FONT_STACK}`;
    const pillSpecs = synergiesList.map((syn) => {
      const text = typeof syn === 'string'
        ? syn
        : `${syn.icon ? `${syn.icon} ` : ''}${syn.name || ''}`.trim();
      const color = (typeof syn === 'object' && syn.color) ? syn.color : '#38bdf8';
      const glow = (typeof syn === 'object' && syn.glow) ? syn.glow : '#e0f2fe';
      const w = Math.min(240, Math.ceil(ctx.measureText(text).width) + 26);
      return { text, color, glow, w };
    });
    const totalW = pillSpecs.reduce((acc, p) => acc + p.w, 0) + pillGap * Math.max(0, pillSpecs.length - 1);
    let px = (W - totalW) / 2;
    for (const ps of pillSpecs) {
      drawRoundedRect(ctx, px, pillY, ps.w, pillH, 13);
      ctx.fillStyle = hexWithAlpha(ps.color, '28', 'rgba(56, 189, 248, 0.16)');
      ctx.fill();
      ctx.strokeStyle = hexWithAlpha(ps.color, 'cc', ps.color);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = ps.glow;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fillTextFit(ctx, ps.text, px + ps.w / 2, pillY + pillH / 2 + 1, ps.w - 16, `700 14px ${FONT_STACK}`, 11);
      ctx.textBaseline = 'alphabetic';
      px += ps.w + pillGap;
    }
  }

  // Optional installed MCP plugin chips strip centered right above the bottom stat boxes
  if (hasPlugins) {
    const chipY = 438;
    const chipH = 28;
    const chipGap = 10;
    const prefixText = '🔌 MCP';
    const prefixFont = `800 13px ${FONT_STACK}`;
    const chipFont = `700 14px ${FONT_STACK}`;

    ctx.font = prefixFont;
    const prefixW = Math.ceil(ctx.measureText(prefixText).width) + 18;
    ctx.font = chipFont;

    const maxStripW = W - 140;
    const rawMaxChipW = Math.floor((maxStripW - prefixW - chipGap * pluginsList.length) / pluginsList.length);
    const maxChipW = Math.max(110, Math.min(230, rawMaxChipW));

    const chipSpecs = pluginsList.map((pl) => {
      const w = Math.min(maxChipW, Math.max(88, Math.ceil(ctx.measureText(pl.text).width) + 28));
      return { ...pl, w };
    });

    const totalStripW = prefixW + chipSpecs.reduce((acc, p) => acc + p.w, 0) + chipGap * chipSpecs.length;
    let cx = (W - totalStripW) / 2;

    // Leading cyber plugin header tag
    ctx.save();
    drawRoundedRect(ctx, cx, chipY, prefixW, chipH, 8);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = prefixFont;
    ctx.fillText(prefixText, cx + prefixW / 2, chipY + chipH / 2 + 1);
    ctx.restore();
    cx += prefixW + chipGap;

    // Glowing cyber plugin chips
    for (const pl of chipSpecs) {
      ctx.save();
      drawRoundedRect(ctx, cx, chipY, pl.w, chipH, 9);
      ctx.shadowColor = hexWithAlpha(pl.color, '99', pl.color);
      ctx.shadowBlur = 10;
      ctx.fillStyle = 'rgba(8, 16, 36, 0.90)';
      ctx.fill();
      ctx.fillStyle = hexWithAlpha(pl.color, '24', 'rgba(56, 189, 248, 0.16)');
      ctx.fill();
      ctx.strokeStyle = hexWithAlpha(pl.color, 'e6', pl.color);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Subtle glowing left circuit accent bar
      ctx.fillStyle = pl.color;
      ctx.fillRect(cx + 6, chipY + 7, 3, chipH - 14);

      ctx.fillStyle = pl.glow;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fillTextFit(ctx, pl.text, cx + pl.w / 2 + 2, chipY + chipH / 2 + 1, pl.w - 22, chipFont, 11);
      ctx.restore();
      cx += pl.w + chipGap;
    }
    ctx.textBaseline = 'alphabetic';
  }

  // Stat boxes along bottom
  const count = Math.max(1, stats.length);
  const gap = 22;
  const maxTotalW = W - 120;
  const boxW = Math.min(240, Math.floor((maxTotalW - gap * (count - 1)) / count));
  const startX = (W - (stats.length * boxW + Math.max(0, stats.length - 1) * gap)) / 2;
  const by = 482;

  stats.forEach((st, i) => {
    const bx = startX + i * (boxW + gap);
    ctx.fillStyle = 'rgba(8, 16, 36, 0.9)';
    ctx.fillRect(bx, by, boxW, 84);
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, boxW, 84);

    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    fillTextFit(ctx, st.label, bx + boxW / 2, by + 30, boxW - 20, `700 16px ${FONT_STACK}`, 12);

    ctx.fillStyle = st.color || '#ffffff';
    fillTextFit(ctx, st.value, bx + boxW / 2, by + 65, boxW - 20, `900 26px ${FONT_STACK}`, 14);
  });

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = `600 15px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('https://agent-arena-yeom6.vercel.app', W - 46, H - 36);

  const filename = `agent-arena-result-${Date.now()}.png`;
  const triggerDownload = (href, revokeAfter = false) => {
    const link = document.createElement('a');
    link.download = filename;
    link.href = href;
    link.click();
    if (revokeAfter) setTimeout(() => URL.revokeObjectURL(href), 1500);
  };

  try {
    if (typeof c.toBlob === 'function') {
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      if (blob) {
        // Mobile Web Share API with PNG file when supported
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && typeof File === 'function') {
          try {
            const file = new File([blob], filename, { type: 'image/png' });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({
                files: [file],
                title: `AGENT ARENA · ${modeLabel}`,
                text: `${headline} — ${subline}`
              });
              return;
            }
          } catch (shareErr) {
            if (shareErr?.name === 'AbortError') return;
            // Fall through to standard file download on share failure
          }
        }
        const url = URL.createObjectURL(blob);
        triggerDownload(url, true);
        return;
      }
    }
    triggerDownload(c.toDataURL('image/png'), false);
  } catch (err) {
    console.warn('Share card download failed:', err);
  }
}

export async function copyResultText({
  modeLabel,
  headline,
  subline,
  stats = [],
  activeSynergies = null,
  installedPlugins = null
}) {
  const lines = [
    `⚔️ [AGENT ARENA · ${modeLabel}]`,
    `${headline} — ${subline}`,
    stats.map(s => `${s.label}: ${s.value}`).join(' | ')
  ];
  if (Array.isArray(activeSynergies) && activeSynergies.length > 0) {
    const synText = activeSynergies
      .map(s => (typeof s === 'string' ? s : `${s.icon || ''} ${s.name || ''}`.trim()))
      .filter(Boolean)
      .join(', ');
    if (synText) lines.push(`🔗 팀 시너지: ${synText}`);
  }
  if (Array.isArray(installedPlugins) && installedPlugins.length > 0) {
    const plugText = installedPlugins
      .map(normalizePluginChip)
      .filter(Boolean)
      .map(p => p.text)
      .join(', ');
    if (plugText) lines.push(`🔌 플러그인: ${plugText}`);
  }
  lines.push(`플레이하기: https://agent-arena-yeom6.vercel.app`);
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
