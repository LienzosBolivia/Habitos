/**
 * charts.js — Treemap jerárquico zoomable y Flujo Sankey (Bitácora · Finanzas).
 * Reutiliza la relajación vertical para que las etiquetas del Sankey nunca se solapen.
 */

import { escapeHtml, formatMoney, round2 } from './models.js';

function getTooltipEl() {
  return document.getElementById('fin-tooltip');
}

function showTooltip(html, clientX, clientY) {
  const tip = getTooltipEl();
  if (!tip) return;
  tip.innerHTML = html;
  tip.classList.remove('fin-hidden');
  const pad = 14;
  const rect = tip.getBoundingClientRect();
  let left = clientX + pad;
  let top = clientY + pad;
  if (left + rect.width > window.innerWidth - 10) left = clientX - rect.width - pad;
  if (top + rect.height > window.innerHeight - 10) top = clientY - rect.height - pad;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, top)}px`;
}

function hideTooltip() {
  const tip = getTooltipEl();
  if (tip) tip.classList.add('fin-hidden');
}

function worstRatio(row, sideLength) {
  if (!row.length || sideLength <= 0) return Infinity;
  let sum = 0;
  let maxA = 0;
  let minA = Infinity;
  for (const item of row) {
    sum += item.area;
    if (item.area > maxA) maxA = item.area;
    if (item.area < minA) minA = item.area;
  }
  if (minA <= 0 || sum <= 0) return Infinity;
  const s2 = sideLength * sideLength;
  const sum2 = sum * sum;
  return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
}

function squarifyLayout(items, x, y, w, h) {
  const totalValue = items.reduce((acc, it) => acc + it.value, 0);
  if (!items.length || totalValue <= 0 || w <= 0 || h <= 0) return [];
  const totalArea = w * h;
  const sorted = items
    .filter((it) => it.value > 0)
    .map((it) => ({ ...it, area: (it.value / totalValue) * totalArea }))
    .sort((a, b) => b.area - a.area);

  const rects = [];
  let rx = x; let ry = y; let rw = w; let rh = h;
  let currentRow = [];
  const remaining = sorted.slice();

  const layoutRow = (row) => {
    const rowArea = row.reduce((acc, it) => acc + it.area, 0);
    if (rw >= rh) {
      const colW = rh > 0 ? rowArea / rh : 0;
      let cy = ry;
      for (const item of row) {
        const ch = colW > 0 ? item.area / colW : 0;
        rects.push({ ...item, x: rx, y: cy, w: colW, h: ch });
        cy += ch;
      }
      rx += colW; rw -= colW;
    } else {
      const rowH = rw > 0 ? rowArea / rw : 0;
      let cx = rx;
      for (const item of row) {
        const cw = rowH > 0 ? item.area / rowH : 0;
        rects.push({ ...item, x: cx, y: ry, w: cw, h: rowH });
        cx += cw;
      }
      ry += rowH; rh -= rowH;
    }
  };

  while (remaining.length > 0) {
    const next = remaining[0];
    const side = Math.min(rw, rh);
    if (currentRow.length === 0 || worstRatio([...currentRow, next], side) <= worstRatio(currentRow, side)) {
      currentRow.push(next);
      remaining.shift();
    } else {
      layoutRow(currentRow);
      currentRow = [];
    }
  }
  if (currentRow.length > 0) layoutRow(currentRow);
  return rects;
}

function getContrastText(hexColor) {
  const hex = String(hexColor || '#2F7D63').replace('#', '');
  if (hex.length !== 6) return '#F1E7CF';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#0A1B27' : '#F4EFE4';
}

export function renderTreemap(container, { items, grandTotal, parentTotal, onZoom, onSelectLeaf }) {
  if (!container) return;
  const width = Math.max(300, Math.floor(container.clientWidth || 720));
  const height = width < 520 ? 320 : 370;

  if (!items || !items.length || parentTotal <= 0) {
    container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:260px;color:var(--fin-muted);font-size:13px;padding:20px;text-align:center;">No hay movimientos clasificados en esta rama para el filtro seleccionado.</div>`;
    return;
  }

  const gap = 3;
  const laidOut = squarifyLayout(items, gap, gap, width - gap * 2, height - gap * 2);

  const rectsSvg = laidOut.map((node, idx) => {
    const rw = Math.max(0, node.w - gap);
    const rh = Math.max(0, node.h - gap);
    const rx = node.x + gap / 2;
    const ry = node.y + gap / 2;
    const textColor = getContrastText(node.color);
    const pctParent = parentTotal > 0 ? ((node.value / parentTotal) * 100).toFixed(1) : '0.0';
    const pctTotal = grandTotal > 0 ? ((node.value / grandTotal) * 100).toFixed(1) : '0.0';
    const canTitle = rw > 70 && rh > 40;
    const canVal = rw > 84 && rh > 60;
    const canHint = node.hasChildren && rw > 94 && rh > 82;
    const clipId = `fin_tm_${idx}`;
    const maxChars = Math.max(3, Math.floor(rw / 7.5));
    const truncated = node.name.length > maxChars ? `${node.name.slice(0, maxChars - 1)}…` : node.name;

    return `
      <g class="fin-tm-node" data-node-id="${escapeHtml(node.id)}" data-has-children="${node.hasChildren ? '1' : '0'}"
         data-name="${escapeHtml(node.name)}" data-value="${node.value}" data-pct-parent="${pctParent}"
         data-pct-total="${pctTotal}" data-count="${node.count}" role="button" tabindex="0">
        <clipPath id="${clipId}"><rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="7" ry="7" /></clipPath>
        <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="7" ry="7" fill="${escapeHtml(node.color)}" stroke="#0A1B27" stroke-opacity="0.35" stroke-width="1" />
        <g clip-path="url(#${clipId})">
          ${canTitle ? `<text x="${rx + 11}" y="${ry + 23}" fill="${textColor}" font-size="${rw > 180 ? 13.5 : 12}" font-weight="600">${escapeHtml(truncated)}</text>` : ''}
          ${canVal ? `<text x="${rx + 11}" y="${ry + 42}" fill="${textColor}" fill-opacity="0.92" font-size="${rw > 180 ? 12.5 : 11}" font-family="IBM Plex Mono, monospace" font-weight="500">${escapeHtml(formatMoney(node.value, 'BOB'))}</text>` : ''}
          ${canVal ? `<text x="${rx + 11}" y="${ry + 58}" fill="${textColor}" fill-opacity="0.78" font-size="10.5" font-weight="500">${pctParent}% del nivel</text>` : ''}
          ${canHint ? `<text x="${rx + 11}" y="${ry + rh - 11}" fill="${textColor}" fill-opacity="0.82" font-size="10.5" font-weight="600">Zoom ▸</text>` : ''}
        </g>
      </g>`;
  }).join('');

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" style="display:block;">${rectsSvg}</svg>`;

  container.querySelectorAll('.fin-tm-node').forEach((el) => {
    const id = el.getAttribute('data-node-id');
    const hasChildren = el.getAttribute('data-has-children') === '1';
    const activate = () => {
      hideTooltip();
      if (hasChildren && typeof onZoom === 'function') onZoom(id);
      else if (typeof onSelectLeaf === 'function') onSelectLeaf(id);
    };
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } });
    el.addEventListener('mousemove', (e) => {
      showTooltip(
        `<strong>${escapeHtml(el.getAttribute('data-name'))}</strong>
         <div class="fin-mono">${escapeHtml(formatMoney(Number(el.getAttribute('data-value')) || 0, 'BOB'))}</div>
         <div style="opacity:0.8;margin-top:2px;">${el.getAttribute('data-pct-parent')}% del nivel · ${el.getAttribute('data-pct-total')}% del total</div>
         <div style="opacity:0.8;">${el.getAttribute('data-count')} mov. · ${hasChildren ? 'Clic para zoom' : 'Clic para detalle'}</div>`,
        e.clientX,
        e.clientY
      );
    });
    el.addEventListener('mouseleave', hideTooltip);
  });
}

export function renderSankey(container, { incomeNodes, expenseNodes, totalIncomeBOB, totalExpenseBOB, onSelectCategory }) {
  if (!container) return;
  const hasIncome = incomeNodes.length > 0 && totalIncomeBOB > 0;
  const hasExpense = expenseNodes.length > 0 && totalExpenseBOB > 0;

  if (!hasIncome && !hasExpense) {
    container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:280px;color:var(--fin-muted);font-size:13px;text-align:center;padding:20px;">Clasifica al menos un ingreso o gasto en este rango para ver el flujo Sankey.</div>`;
    return;
  }

  const width = Math.max(660, Math.floor((container.clientWidth || 840) - 20));
  const netSavings = round2(totalIncomeBOB - totalExpenseBOB);
  const reserveUse = netSavings < 0 ? Math.abs(netSavings) : 0;
  const flowTotal = Math.max(totalIncomeBOB, totalExpenseBOB, 1);

  const leftItems = incomeNodes.map((n) => ({ ...n, side: 'left' }));
  if (reserveUse > 0) leftItems.push({ id: '__reserve_use__', name: 'Uso de Reservas', value: reserveUse, color: '#C9974A', isSynthetic: true });

  const rightItems = expenseNodes.map((n) => ({ ...n, side: 'right' }));
  if (netSavings > 0) rightItems.push({ id: '__net_savings__', name: 'Ahorro Neto', value: netSavings, color: '#5FA177', isSynthetic: true });

  const maxNodes = Math.max(leftItems.length, rightItems.length, 3);
  const nodeGap = 14;
  const topPad = 36;
  const bottomPad = 34;
  const minLabelStep = 36;
  const innerHeight = Math.max(320, maxNodes * 56);
  const height = innerHeight + topPad + bottomPad;

  const colPadX = 195;
  const nodeW = 15;
  const leftX = colPadX;
  const centerX = Math.round(width / 2 - nodeW / 2);
  const rightX = width - colPadX - nodeW;

  const layoutColumn = (list, availH) => {
    const total = list.reduce((a, b) => a + b.value, 0) || 1;
    const totalGaps = Math.max(0, list.length - 1) * nodeGap;
    const usableH = Math.max(80, availH - totalGaps);
    const rawHeights = list.map((it) => Math.max(10, (it.value / total) * usableH));
    const rawSum = rawHeights.reduce((a, b) => a + b, 0) || 1;
    const scale = rawSum > usableH ? usableH / rawSum : 1;

    let y = topPad + Math.max(0, (availH - (rawSum * scale + totalGaps)) / 2);
    const boxes = list.map((it, idx) => {
      const h = Math.max(8, rawHeights[idx] * scale);
      const box = { ...it, y, h, labelY: y + h / 2 };
      y += h + nodeGap;
      return box;
    });

    for (let i = 1; i < boxes.length; i += 1) {
      if (boxes[i].labelY - boxes[i - 1].labelY < minLabelStep) {
        boxes[i].labelY = boxes[i - 1].labelY + minLabelStep;
      }
    }
    const maxLabelY = height - bottomPad + 8;
    if (boxes.length > 0 && boxes[boxes.length - 1].labelY > maxLabelY) {
      const overflow = boxes[boxes.length - 1].labelY - maxLabelY;
      for (let i = boxes.length - 1; i >= 0; i -= 1) {
        boxes[i].labelY -= overflow;
        if (i < boxes.length - 1 && boxes[i + 1].labelY - boxes[i].labelY < minLabelStep) {
          boxes[i].labelY = boxes[i + 1].labelY - minLabelStep;
        }
      }
    }
    return boxes;
  };

  const leftBoxes = layoutColumn(leftItems, innerHeight);
  const rightBoxes = layoutColumn(rightItems, innerHeight);
  const hubH = Math.max(80, Math.min(innerHeight, innerHeight * 0.72));
  const hubY = topPad + (innerHeight - hubH) / 2;

  const buildPath = (x1, y1Top, y1Bot, x2, y2Top, y2Bot) => {
    const cx = (x1 + x2) / 2;
    return `M ${x1} ${y1Top} C ${cx} ${y1Top}, ${cx} ${y2Top}, ${x2} ${y2Top} L ${x2} ${y2Bot} C ${cx} ${y2Bot}, ${cx} ${y1Bot}, ${x1} ${y1Bot} Z`;
  };

  const leftTotal = leftBoxes.reduce((a, b) => a + b.value, 0) || 1;
  let hubLeftCursor = hubY;
  const leftLinksSvg = leftBoxes.map((b, i) => {
    const sliceH = (b.value / leftTotal) * hubH;
    const d = buildPath(leftX + nodeW, b.y, b.y + b.h, centerX, hubLeftCursor, hubLeftCursor + sliceH);
    hubLeftCursor += sliceH;
    const pct = ((b.value / flowTotal) * 100).toFixed(1);
    return `<path class="fin-sk-link" data-group="left_${i}" d="${d}" fill="${escapeHtml(b.color)}" fill-opacity="0.42"
      data-label="${escapeHtml(b.name)} → Flujo Total" data-value="${b.value}" data-pct="${pct}"
      data-cat-id="${b.isSynthetic ? '' : escapeHtml(b.id)}" />`;
  }).join('');

  const rightTotal = rightBoxes.reduce((a, b) => a + b.value, 0) || 1;
  let hubRightCursor = hubY;
  const rightLinksSvg = rightBoxes.map((b, i) => {
    const sliceH = (b.value / rightTotal) * hubH;
    const d = buildPath(centerX + nodeW, hubRightCursor, hubRightCursor + sliceH, rightX, b.y, b.y + b.h);
    hubRightCursor += sliceH;
    const pct = ((b.value / flowTotal) * 100).toFixed(1);
    return `<path class="fin-sk-link" data-group="right_${i}" d="${d}" fill="${escapeHtml(b.color)}" fill-opacity="0.44"
      data-label="Flujo Total → ${escapeHtml(b.name)}" data-value="${b.value}" data-pct="${pct}"
      data-cat-id="${b.isSynthetic ? '' : escapeHtml(b.id)}" />`;
  }).join('');

  const leftNodesSvg = leftBoxes.map((b, i) => {
    const midY = b.y + b.h / 2;
    const ly = b.labelY;
    const leader = Math.abs(ly - midY) > 6 ? `<line x1="${leftX - 2}" y1="${midY}" x2="${leftX - 8}" y2="${ly}" stroke="#274D63" stroke-width="1" />` : '';
    const shortName = b.name.length > 22 ? `${b.name.slice(0, 21)}…` : b.name;
    return `
      <g class="fin-sk-node" data-group="left_${i}" data-cat-id="${b.isSynthetic ? '' : escapeHtml(b.id)}" style="cursor:${b.isSynthetic ? 'default' : 'pointer'};">
        <rect x="${leftX}" y="${b.y}" width="${nodeW}" height="${b.h}" rx="3" fill="${escapeHtml(b.color)}" />
        ${leader}
        <text x="${leftX - 11}" y="${ly - 3}" text-anchor="end" fill="#EDE6D6" font-size="12" font-weight="600">${escapeHtml(shortName)}</text>
        <text x="${leftX - 11}" y="${ly + 12}" text-anchor="end" fill="#8FA6B2" font-size="10.5" font-family="IBM Plex Mono, monospace">${escapeHtml(formatMoney(b.value, 'BOB'))}</text>
      </g>`;
  }).join('');

  const rightNodesSvg = rightBoxes.map((b, i) => {
    const midY = b.y + b.h / 2;
    const ly = b.labelY;
    const leader = Math.abs(ly - midY) > 6 ? `<line x1="${rightX + nodeW + 2}" y1="${midY}" x2="${rightX + nodeW + 8}" y2="${ly}" stroke="#274D63" stroke-width="1" />` : '';
    const shortName = b.name.length > 22 ? `${b.name.slice(0, 21)}…` : b.name;
    return `
      <g class="fin-sk-node" data-group="right_${i}" data-cat-id="${b.isSynthetic ? '' : escapeHtml(b.id)}" style="cursor:${b.isSynthetic ? 'default' : 'pointer'};">
        <rect x="${rightX}" y="${b.y}" width="${nodeW}" height="${b.h}" rx="3" fill="${escapeHtml(b.color)}" />
        ${leader}
        <text x="${rightX + nodeW + 11}" y="${ly - 3}" text-anchor="start" fill="#EDE6D6" font-size="12" font-weight="600">${escapeHtml(shortName)}</text>
        <text x="${rightX + nodeW + 11}" y="${ly + 12}" text-anchor="start" fill="#8FA6B2" font-size="10.5" font-family="IBM Plex Mono, monospace">${escapeHtml(formatMoney(b.value, 'BOB'))}</text>
      </g>`;
  }).join('');

  const centerSvg = `
    <g>
      <rect x="${centerX}" y="${hubY}" width="${nodeW}" height="${hubH}" rx="4" fill="#E3BD7C" />
      <text x="${centerX + nodeW / 2}" y="${hubY - 12}" text-anchor="middle" fill="#E3BD7C" font-size="11.5" font-weight="700">Flujo Consolidado</text>
      <text x="${centerX + nodeW / 2}" y="${hubY + hubH + 17}" text-anchor="middle" fill="#C9BB98" font-size="11" font-family="IBM Plex Mono, monospace">${escapeHtml(formatMoney(flowTotal, 'BOB'))}</text>
    </g>`;

  const colHeaders = `
    <text x="${leftX + nodeW}" y="16" text-anchor="end" fill="#8FA6B2" font-size="10.5" font-weight="600" letter-spacing="0.08em">FUENTES DE INGRESO</text>
    <text x="${rightX}" y="16" text-anchor="start" fill="#8FA6B2" font-size="10.5" font-weight="600" letter-spacing="0.08em">DESTINO Y AHORRO</text>`;

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="display:block;min-width:660px;margin:0 auto;">${colHeaders}${leftLinksSvg}${rightLinksSvg}${leftNodesSvg}${centerSvg}${rightNodesSvg}</svg>`;

  const allLinks = container.querySelectorAll('.fin-sk-link');
  const setHighlight = (group) => {
    allLinks.forEach((l) => {
      if (!group) l.classList.remove('dimmed', 'highlighted');
      else if (l.getAttribute('data-group') === group) { l.classList.add('highlighted'); l.classList.remove('dimmed'); }
      else { l.classList.add('dimmed'); l.classList.remove('highlighted'); }
    });
  };

  allLinks.forEach((link) => {
    const group = link.getAttribute('data-group');
    const catId = link.getAttribute('data-cat-id');
    link.addEventListener('mousemove', (e) => {
      setHighlight(group);
      showTooltip(
        `<strong>${escapeHtml(link.getAttribute('data-label'))}</strong>
         <div class="fin-mono">${escapeHtml(formatMoney(Number(link.getAttribute('data-value')) || 0, 'BOB'))}</div>
         <div style="opacity:0.8;">${link.getAttribute('data-pct')}% del flujo</div>`,
        e.clientX,
        e.clientY
      );
    });
    link.addEventListener('mouseleave', () => { setHighlight(null); hideTooltip(); });
    if (catId && typeof onSelectCategory === 'function') {
      link.addEventListener('click', () => { hideTooltip(); onSelectCategory(catId); });
    }
  });

  container.querySelectorAll('.fin-sk-node').forEach((node) => {
    const group = node.getAttribute('data-group');
    const catId = node.getAttribute('data-cat-id');
    node.addEventListener('mouseenter', () => setHighlight(group));
    node.addEventListener('mouseleave', () => setHighlight(null));
    if (catId && typeof onSelectCategory === 'function') {
      node.addEventListener('click', () => { hideTooltip(); onSelectCategory(catId); });
    }
  });
}
