// ━━━━━━━━━━━━━━━━━ STATE ━━━━━━━━━━━━━━━━━

let points = [];
let hullIndices = [];
let animId = null;
let canvas, ctx;
let canvasW, canvasH;
const DPR = window.devicePixelRatio || 1;

// Minimalist Theme Colors
const COLORS = {
    bg:         '#222222',
    gridLine:   'rgba(255, 255, 255, 0.04)',
    axisLine:   'rgba(255, 255, 255, 0.15)',
    axisText:   'rgba(255, 255, 255, 0.25)',
    point:      '#dce6f0',
    pivot:      '#facc15',
    hull:       '#4ade80',
    hullFill:   'rgba(74, 222, 128, 0.08)',
    triangle:   '#60a5fa',
    triangleFill: 'rgba(96, 165, 250, 0.1)',
    scanning:   '#f97316',
    rejected:   '#f87171',
    text:       '#a0a0a0',
    candidate:  'rgba(255, 255, 255, 0.2)',
};

const POINT_R = 5;
const PIVOT_R = 6;

// ━━━━━━━━━━━━━━━━━ INIT ━━━━━━━━━━━━━━━━━

window.addEventListener('DOMContentLoaded', () => {
    canvas = document.getElementById('hullCanvas');
    ctx = canvas.getContext('2d');
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    canvas.addEventListener('click', onCanvasClick);
    drawScene();
});

function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    canvasW = rect.width;
    canvasH = Math.max(420, Math.min(520, window.innerHeight * 0.55));
    canvas.width = canvasW * DPR;
    canvas.height = canvasH * DPR;
    canvas.style.width = canvasW + 'px';
    canvas.style.height = canvasH + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawScene();
}

// ━━━━━━━━━━━━━━━━━ GEOMETRY ━━━━━━━━━━━━━━━━━

/** Cross product of vectors OA and OB.
 *  In standard math coords: >0 = CCW.  In canvas (y-down): <0 = CCW.
 *  We negate to make >0 = CCW in canvas coords. */
function cross(O, A, B) {
    return -((A.x - O.x) * (B.y - O.y) - (A.y - O.y) * (B.x - O.x));
}

function calcDist(O, A, B) {
    // Distance from point B to line OA is exactly proportional to magnitude of cross product
    return Math.abs(cross(O, A, B));
}

// ━━━━━━━━━━━━━━━━━ QUICKHULL (DIVIDE & CONQUER) ━━━━━━━━━━━━━━━━━

function quickHull(pts) {
    const n = pts.length;
    if (n < 3) return { hull: pts.map((_, i) => i), steps: [] };

    const steps = [];

    // 1. Find leftmost and rightmost
    let minX = 0, maxX = 0;
    for (let i = 1; i < pts.length; i++) {
        if (pts[i].x < pts[minX].x) minX = i;
        if (pts[i].x > pts[maxX].x) maxX = i;
    }

    steps.push({
        type: 'info',
        text: `Found initial extreme points <span class="hl-gold">P${minX}</span> (left) and <span class="hl-gold">P${maxX}</span> (right).`,
        candidateEdges: [[minX, maxX]],
        highlightPoints: [minX, maxX]
    });

    let s1 = [], s2 = [];
    for (let i = 0; i < pts.length; i++) {
        if (i === minX || i === maxX) continue;
        let c = cross(pts[minX], pts[maxX], pts[i]);
        if (c > 1e-9) s1.push(i); // Visually above
        else if (c < -1e-9) s2.push(i); // Visually below
    }

    steps.push({
        type: 'sort',
        text: `Divided points into the set above the dividing line (<span class="hl-blue">S1: ${s1.length} pts</span>) and below it (<span class="hl-purple">S2: ${s2.length} pts</span>). Collinear points inside the segment are implicitly discarded.`,
        candidateEdges: [[minX, maxX]],
        group1: s1.slice(),
        group2: s2.slice()
    });

    function findSideHull(p1, p2, set, sideName) {
        if (set.length === 0) return [];

        let farthestIdx = -1;
        let maxDist = -Infinity;
        for (let i = 0; i < set.length; i++) {
            let pIdx = set[i];
            let dist = calcDist(pts[p1], pts[p2], pts[pIdx]);
            if (dist > maxDist) {
                maxDist = dist;
                farthestIdx = pIdx;
            }
        }

        let C = farthestIdx;
        steps.push({
            type: 'push',
            text: `Found farthest point <span class="hl-gold">P${C}</span> in ${sideName}. Forming a triangle with baseline P${p1}-P${p2}.`,
            candidateEdges: [[p1, p2]],
            highlightPoints: [C],
            triangleFill: [p1, C, p2],
            group1: set.slice()
        });

        let s11 = [], s12 = [];
        let discarded = [];
        for (let i = 0; i < set.length; i++) {
            let p = set[i];
            if (p === C) continue;
            // The region outside P1->C
            if (cross(pts[p1], pts[C], pts[p]) > 1e-9) {
                s11.push(p);
            } 
            // The region outside C->P2
            else if (cross(pts[C], pts[p2], pts[p]) > 1e-9) {
                s12.push(p);
            } 
            // Inside the triangle (or collinear to bounding segments without being extreme)
            else {
                discarded.push(p);
            }
        }

        if (discarded.length > 0) {
            steps.push({
                type: 'pop',
                text: `Discarded <span class="hl-red">${discarded.length}</span> points found inside the triangle P${p1}-P${C}-P${p2}.`,
                rejectedPoints: discarded.slice(),
                triangleFill: [p1, C, p2],
                group1: s11.slice(),
                group2: s12.slice(),
                candidateEdges: [[p1, C], [C, p2]]
            });
        }

        const left = findSideHull(p1, C, s11, `region outside P${p1}-P${C}`);
        const right = findSideHull(C, p2, s12, `region outside P${C}-P${p2}`);

        return [...left, C, ...right];
    }

    const upperHull = findSideHull(minX, maxX, s1, "Upper Subset");
    const lowerHull = findSideHull(maxX, minX, s2, "Lower Subset");

    const finalHull = [minX, ...lowerHull.reverse(), maxX, ...upperHull.reverse()];

    steps.push({
        type: 'info',
        text: `✓ Quickhull complete with <span class="hl-gold">${finalHull.length}</span> bounding vertices.`,
        hullEdges: finalHull.slice(),
        filledHull: true
    });

    return { hull: finalHull, steps };
}


// ━━━━━━━━━━━━━━━━━ DRAWING ━━━━━━━━━━━━━━━━━

function drawScene(highlight = {}) {
    ctx.clearRect(0, 0, canvasW, canvasH);

    // Background
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Coordinate Plane / Grid
    drawGrid();

    const {
        hullEdges = [],
        candidateEdges = [],
        highlightPoints = null,
        group1 = [],
        group2 = [],
        rejectedPoints = [],
        triangleFill = null,
        filledHull = false,
    } = highlight;

    const drawPolygon = (edges, strokeColor, fillColor, isClosed) => {
        if (edges.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(points[edges[0]].x, points[edges[0]].y);
        for (let i = 1; i < edges.length; i++) {
            ctx.lineTo(points[edges[i]].x, points[edges[i]].y);
        }
        if (isClosed && edges.length >= 3) {
            ctx.closePath();
            ctx.fillStyle = fillColor;
            ctx.fill();
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    };

    if (filledHull && hullEdges.length >= 3) {
        drawPolygon(hullEdges, COLORS.hull, COLORS.hullFill, true);
    } else if (hullEdges.length >= 2) {
        drawPolygon(hullEdges, COLORS.hull, COLORS.hullFill, false);
    }

    // Candidate edges (dashed lines)
    if (candidateEdges && candidateEdges.length > 0) {
        candidateEdges.forEach(edge => {
            const [from, to] = edge;
            ctx.beginPath();
            ctx.moveTo(points[from].x, points[from].y);
            ctx.lineTo(points[to].x, points[to].y);
            ctx.strokeStyle = COLORS.pivot;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
        });
    }

    // Triangle Fill
    if (triangleFill && triangleFill.length === 3) {
        ctx.beginPath();
        ctx.moveTo(points[triangleFill[0]].x, points[triangleFill[0]].y);
        ctx.lineTo(points[triangleFill[1]].x, points[triangleFill[1]].y);
        ctx.lineTo(points[triangleFill[2]].x, points[triangleFill[2]].y);
        ctx.closePath();
        ctx.fillStyle = COLORS.triangleFill;
        ctx.fill();
        ctx.strokeStyle = COLORS.triangle;
        ctx.lineWidth = 1;
        ctx.stroke();
    }

    // Draw points
    points.forEach((p, i) => {
        let color = COLORS.point;
        let r = POINT_R;

        if (group1 && group1.includes(i)) {
            color = COLORS.triangle; 
        }
        if (group2 && group2.includes(i)) {
            color = '#c084fc'; // Purple for set 2
        }
        if (rejectedPoints && rejectedPoints.includes(i)) {
            color = COLORS.rejected;
        }
        if (highlightPoints && highlightPoints.includes(i)) {
            color = COLORS.scanning;
            r = POINT_R + 1;
        }
        if (hullEdges && hullEdges.includes(i)) {
            color = COLORS.hull;
            r = POINT_R + 1;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        // Label
        ctx.fillStyle = COLORS.text;
        ctx.font = "9px monospace";
        ctx.textAlign = 'center';
        ctx.fillText(`P${i}`, p.x, p.y - r - 5);
    });
}

function drawGrid() {
    const step = 50;
    
    // Draw minor grid lines
    ctx.strokeStyle = COLORS.gridLine;
    ctx.lineWidth = 1;
    for (let x = step; x < canvasW; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvasH); ctx.stroke();
    }
    for (let y = step; y < canvasH; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvasW, y); ctx.stroke();
    }
    
    // Draw axes (X top, Y left)
    ctx.strokeStyle = COLORS.axisLine;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(canvasW, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, canvasH); ctx.stroke();
    
    // Draw coordinate plane markings (Ruler-style)
    ctx.fillStyle = COLORS.axisText;
    ctx.font = "9px monospace";
    ctx.textAlign = 'center';
    
    for (let x = step; x < canvasW; x += step) {
        ctx.fillText(x, x, 14);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 4); ctx.stroke(); // X tick
    }
    
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let y = step; y < canvasH; y += step) {
        ctx.fillText(y, 6, y);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(4, y); ctx.stroke(); // Y tick
    }
    
    ctx.fillText("0,0", 6, 12);
    ctx.textBaseline = 'alphabetic'; // reset
}

// ━━━━━━━━━━━━━━━━━ UI UPDATES ━━━━━━━━━━━━━━━━━

function updateStack(stackIndices) {
    const container = document.getElementById('stackDisplay');
    container.innerHTML = '';
    if (!stackIndices || stackIndices.length === 0) {
        container.innerHTML = '<span style="color:var(--text-muted); font-size:0.75rem;">Empty</span>';
        return;
    }
    stackIndices.forEach(idx => {
        const span = document.createElement('span');
        span.className = 'stack-item';
        span.textContent = `P${idx}`;
        container.appendChild(span);
    });
}

function updateStats(hull) {
    document.getElementById('statPoints').textContent = points.length;
    if (hull) {
        document.getElementById('statHull').textContent = hull.length;
        document.getElementById('statInterior').textContent = points.length - hull.length;
    } else {
        document.getElementById('statHull').textContent = '—';
        document.getElementById('statInterior').textContent = '—';
    }
}


function addStep(step, idx) {
    const list = document.getElementById('stepsList');
    const div = document.createElement('div');
    div.className = 'step-item';

    let numCls = 'info';
    if (step.type === 'push') numCls = 'push';
    else if (step.type === 'pop') numCls = 'pop';
    else if (step.type === 'sort') numCls = 'sort';

    div.innerHTML = `<span class="step-num ${numCls}">${idx + 1}</span><div class="step-text">${step.text}</div>`;
    list.appendChild(div);
    list.scrollTop = list.scrollHeight;
}

function clearSteps() {
    document.getElementById('stepsList').innerHTML = '';
}

// ━━━━━━━━━━━━━━━━━ ACTIONS ━━━━━━━━━━━━━━━━━

function onCanvasClick(e) {
    if (animId) return; // don't add during animation
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    // Clamp to canvas margin
    const mx = 30;
    const px = Math.max(mx, Math.min(canvasW - mx, x));
    const py = Math.max(mx, Math.min(canvasH - mx, y));
    
    points.push({ x: px, y: py });
    hullIndices = [];
    drawScene();
    updateStats(null);
}

function generateRandom() {
    cancelAnimation();
    const n = parseInt(document.getElementById('pointCount').value) || 15;
    const mx = 40;
    points = [];
    for (let i = 0; i < n; i++) {
        points.push({
            x: mx + Math.random() * (canvasW - mx * 2),
            y: mx + Math.random() * (canvasH - mx * 2),
        });
    }
    hullIndices = [];
    drawScene();
    updateStats(null);
    clearSteps();
    updateStack([]);
}

function clearAll() {
    cancelAnimation();
    points = [];
    hullIndices = [];
    drawScene();
    updateStats(null);
    clearSteps();
    updateStack([]);
}

function runInstant() {
    cancelAnimation();
    if (points.length < 3) return;

    const { hull, steps } = quickHull(points);
    hullIndices = hull;

    drawScene({
        hullEdges: hull,
        filledHull: true,
    });

    updateStats(hull);
    document.getElementById('statSteps').textContent = steps.length;

    clearSteps();
    steps.forEach((s, i) => addStep(s, i));
    updateStack(hull);
}

function runAnimated() {
    cancelAnimation();
    if (points.length < 3) return;

    const { hull, steps } = quickHull(points);
    const speed = parseInt(document.getElementById('speedSelect').value);

    clearSteps();
    updateStack([]);
    updateStats(null);
    document.getElementById('statSteps').textContent = steps.length;

    let idx = 0;

    function tick() {
        if (idx >= steps.length) {
            // Final state
            drawScene({
                hullEdges: hull,
                filledHull: true,
            });
            updateStats(hull);
            updateStack(hull);
            animId = null;
            return;
        }

        const step = steps[idx];
        const highlight = {};

        if (step.hullEdges) highlight.hullEdges = step.hullEdges;
        if (step.candidateEdges) highlight.candidateEdges = step.candidateEdges;
        if (step.highlightPoints) highlight.highlightPoints = step.highlightPoints;
        if (step.group1) highlight.group1 = step.group1;
        if (step.group2) highlight.group2 = step.group2;
        if (step.rejectedPoints) highlight.rejectedPoints = step.rejectedPoints;
        if (step.triangleFill) highlight.triangleFill = step.triangleFill;
        if (step.filledHull) highlight.filledHull = step.filledHull;

        drawScene(highlight);
        addStep(step, idx);

        if (step.hullEdges) updateStack(step.hullEdges);

        const currentStack = step.hullEdges || [];
        document.getElementById('statHull').textContent = currentStack.length;

        idx++;
        animId = setTimeout(tick, speed);
    }

    tick();
}

function cancelAnimation() {
    if (animId) {
        clearTimeout(animId);
        animId = null;
    }
}

function generatePreset(type) {
    cancelAnimation();
    const cx = canvasW / 2;
    const cy = canvasH / 2;
    const r = Math.min(canvasW, canvasH) * 0.35;

    points = [];

    if (type === 'circle') {
        const n = 12;
        for (let i = 0; i < n; i++) {
            const angle = (2 * Math.PI * i) / n;
            points.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
        }
        for (let i = 0; i < 5; i++) {
            const angle = Math.random() * Math.PI * 2;
            const d = Math.random() * r * 0.5;
            points.push({ x: cx + d * Math.cos(angle), y: cy + d * Math.sin(angle) });
        }
    } else if (type === 'triangle') {
        const pts = [
            { x: cx, y: cy - r },
            { x: cx - r * 0.87, y: cy + r * 0.5 },
            { x: cx + r * 0.87, y: cy + r * 0.5 },
        ];
        points.push(...pts);
        for (let i = 0; i < 8; i++) {
            const a = Math.random(), b = Math.random();
            const sa = Math.min(a, b), sb = Math.max(a, b);
            const px = pts[0].x * sa + pts[1].x * (sb - sa) + pts[2].x * (1 - sb);
            const py = pts[0].y * sa + pts[1].y * (sb - sa) + pts[2].y * (1 - sb);
            points.push({ x: px, y: py });
        }
    } else if (type === 'star') {
        for (let i = 0; i < 10; i++) {
            const angle = (Math.PI * 2 * i) / 10 - Math.PI / 2;
            const rad = i % 2 === 0 ? r : r * 0.4;
            points.push({ x: cx + rad * Math.cos(angle), y: cy + rad * Math.sin(angle) });
        }
        for (let i = 0; i < 4; i++) {
            points.push({ x: cx + (Math.random() - 0.5) * r * 0.4, y: cy + (Math.random() - 0.5) * r * 0.4 });
        }
    }

    hullIndices = [];
    drawScene();
    updateStats(null);
    clearSteps();
    updateStack([]);
}
