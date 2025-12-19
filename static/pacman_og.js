
// Pac-Man (OG-style) — robust ghosts release + "eyes" return + tile-step movement
// Fixes: proper gate/house passability by state, BFS to nearest gate while in-house, eyes return & revive,
// intersection reverse fallback, tile-per-tick movement (no fractional stall), plus OG-like behaviors.

(function(){
  const TILE = 24;

  // --- MAZE ---
  // '#': wall, '.': dot, 'o': power pellet, ' ': empty, 'X': gate, 'H': house interior
  const MAZE = [
    '############################',
    '#............##............#',
    '#.####.#####.##.#####.####.#',
    '#o####.#####.##.#####.####o#',
    '#.####.#####.##.#####.####.#',
    '#..........................#',
    '#.####.##.########.##.####.#',
    '#.####.##.########.##.####.#',
    '#......##....##....##......#',
    '######.##### ## #####.######',
    '######.##### ## #####.######',
    '######.##          ##.######',
    '######.## ###HH### ##.######',
    'XXXXXX.   # HHHH #   .XXXXXX',
    '######.## # HXXH # ##.######',
    '######.## # HHHH # ##.######',
    '######.## ######## ##.######',
    '#............##............#',
    '#.####.#####.##.#####.####.#',
    '#o..##................##..o#',
    '###.##.##.########.##.##.###',
    '#......##....##....##......#',
    '#.##########.##.##########.#',
    '#..........................#',
    '#.####.#####.##.#####.####.#',
    '#o####.#####.##.#####.####o#',
    '#....#................#....#',
    '####.#.##.########.##.#.####',
    '#......##....##....##......#',
    '############################'
  ];

  // --- derive grid ---
  let grid = MAZE.map(r => r.split(''));
  const ROWS = grid.length;
  const COLS = Math.max(...grid.map(r => r.length));
  grid = grid.map(r => r.length < COLS ? r.concat(Array(COLS - r.length).fill(' ')) : r);

  // precompute gates
  const GATE_POS = [];
  for (let y=0; y<ROWS; y++) for (let x=0; x<COLS; x++) if (grid[y][x] === 'X') GATE_POS.push({x,y});

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  canvas.width  = COLS*TILE;
  canvas.height = ROWS*TILE;

  const scoreEl = document.getElementById('score');
  const livesEl = document.getElementById('lives');
  const modeEl  = document.getElementById('mode');

  const WALL   = '#', DOT='.', PELLET='o', EMPTY=' ', GATE='X', HOUSE='H';

  // game state
  let score=0, lives=3, paused=false, dead=false;
  function countDots(){ let n=0; for(let y=0;y<ROWS;y++) for(let x=0;x<COLS;x++){ const c=grid[y][x]; if(c===DOT||c===PELLET) n++; } return n; }
  let dotsRemaining = countDots();
  let dotsEaten = 0;

  // cycles (level 1)
  const cycles = [
    {mode:'scatter', secs:7}, {mode:'chase', secs:20},
    {mode:'scatter', secs:7}, {mode:'chase', secs:20},
    {mode:'scatter', secs:5}, {mode:'chase', secs:20},
    {mode:'scatter', secs:5}, {mode:'chase', secs:9999}
  ];
  let cycleIndex=0, cycleTimer=cycles[0].secs*1000, globalMode=cycles[0].mode;
  modeEl.textContent = globalMode;

  // frightened
  const FRIGHT_SECS=6, FRIGHT_FLASH_SECS=2;
  let frightenedUntil=0;

  // tunnel slowdown (visual – movement is tile-per-tick; slowdown not applied to steps here)
  const TUNNEL_ROWS = new Set([14]);
  const inTunnel = y => TUNNEL_ROWS.has(y);

  // entities
  const pac = { x:13, y:23, dx:0, dy:0, mouthPhase:0 };

  function makeGhost(name,color,x,y,dx,dy){
    return {
      name, color, x, y, dx, dy,
      mode:'scatter', eyes:false,
      inHouse: grid[y][x]===HOUSE,
      leavingHouse:false,
      reviveTimer:0,
      target:{x:0,y:0}
    };
  }

  const ghosts = [
    makeGhost('blinky','red',   13,11, 1,0),  // above house
    makeGhost('pinky','pink',   14,14, 0,0),  // in house
    makeGhost('inky','cyan',    13,14, 0,0),  // in house
    makeGhost('clyde','orange', 12,14, 0,0)   // in house
  ];

  const releaseDots = { pinky:0, inky:30, clyde:60 };

  // passability
  function tilePassableForPac(x,y){
    if (y<0||y>=ROWS||x<0||x>=COLS) return false;
    const t=grid[y][x];
    return t!==WALL && t!==HOUSE && t!==GATE;
  }
  function tilePassableForGhost(g,x,y){
    if (y<0||y>=ROWS||x<0||x>=COLS) return false;
    const t=grid[y][x];
    if (t===WALL) return false;
    if (t===HOUSE) return (g.inHouse || g.leavingHouse || g.eyes); // allow inside when in/leaving or eyes
    if (t===GATE)  return (g.leavingHouse || g.eyes);              // allow across gate when exiting or eyes
    return true;
  }

  const isGate = (x,y) => grid[y]?.[x]===GATE;
  const isHouse= (x,y) => grid[y]?.[x]===HOUSE;

  // modes
  function updateModes(dt){
    cycleTimer -= dt;
    if (cycleTimer<=0){
      cycleIndex = Math.min(cycleIndex+1, cycles.length-1);
      globalMode = cycles[cycleIndex].mode;
      cycleTimer = cycles[cycleIndex].secs*1000;
      modeEl.textContent = globalMode;
      // reverse on flip
      for(const g of ghosts){ g.dx=-g.dx; g.dy=-g.dy; }
    }
    // frightened expiry
    if (performance.now() >= frightenedUntil){
      for(const g of ghosts) if (g.mode==='frightened') g.mode = globalMode;
    }
  }

  // eat
  function eatAt(x,y){
    const t=grid[y][x];
    if (t===DOT){ grid[y][x]=EMPTY; score+=10; dotsRemaining--; dotsEaten++; }
    else if (t===PELLET){
      grid[y][x]=EMPTY; score+=50; dotsRemaining--; dotsEaten++;
      frightenedUntil = performance.now()+FRIGHT_SECS*1000;
      for(const g of ghosts) g.mode='frightened';
    }
  }

  // targets
  function aheadTile(ent,n){
    return { x: ent.x + (ent.dx ? ent.dx*n : 0), y: ent.y + (ent.dy ? ent.dy*n : 0) };
  }
  function nearestGateTarget(fromX,fromY){
    let best=GATE_POS[0], bestD=Infinity;
    for(const gp of GATE_POS){
      const d = Math.abs(gp.x-fromX)+Math.abs(gp.y-fromY);
      if (d<bestD){ bestD=d; best=gp; }
    }
    return best || {x:13,y:14};
  }

  function ghostTargets(){
    for(const g of ghosts){
      if (g.eyes){
        g.target = {x:13,y:14}; // eyes go home
        continue;
      }
      if (g.inHouse || g.leavingHouse){
        const gate = nearestGateTarget(g.x, g.y);
        g.target = {x:gate.x, y:gate.y};
        continue;
      }
      const mode = (g.mode==='frightened') ? 'frightened' : globalMode;
      if (mode==='scatter'){
        if (g.name==='blinky') g.target={x:25,y:1};
        if (g.name==='pinky')  g.target={x:2,y:1};
        if (g.name==='inky')   g.target={x:25,y:29};
        if (g.name==='clyde')  g.target={x:2,y:29};
      } else if (mode==='chase'){
        const ahead = aheadTile(pac, g.name==='pinky'?4:2);
        if (g.name==='blinky') g.target={x:pac.x,y:pac.y};
        else if (g.name==='pinky'){
          let tx=ahead.x, ty=ahead.y;
          if (pac.dy<0 && pac.dx===0){ tx=pac.x-4; ty=pac.y-4; } // OG up-bug
          g.target={x:tx,y:ty};
        } else if (g.name==='inky'){
          const bl=ghosts.find(s=>s.name==='blinky');
          const two=aheadTile(pac,2);
          const vx=two.x - bl.x, vy=two.y - bl.y;
          g.target={x: two.x + 2*vx, y: two.y + 2*vy};
        } else if (g.name==='clyde'){
          const dist = Math.abs(g.x-pac.x)+Math.abs(g.y-pac.y);
          g.target = (dist>=8) ? {x:pac.x,y:pac.y} : {x:2,y:29};
        }
      } else { // frightened
        g.target = {x: g.x + [-1,0,1][Math.floor(Math.random()*3)],
                    y: g.y + [-1,0,1][Math.floor(Math.random()*3)]};
      }
    }
  }

  // BFS distance (ghost-aware)
  function distGhost(g, fromX,fromY, toX,toY){
    toX=Math.max(0,Math.min(COLS-1,toX));
    toY=Math.max(0,Math.min(ROWS-1,toY));
    const k=(x,y)=>`${x},${y}`;
    const q=[{x:fromX,y:fromY,d:0}], seen=new Set([k(fromX,fromY)]);
    const dirs=[{dx:0,dy:-1,name:'U'},{dx:-1,dy:0,name:'L'},{dx:0,dy:1,name:'D'},{dx:1,dy:0,name:'R'}];
    while(q.length){
      const cur=q.shift();
      if (cur.x===toX && cur.y===toY) return cur.d;
      for(const d of dirs){
        const nx=cur.x+d.dx, ny=cur.y+d.dy, kk=k(nx,ny);
        if (seen.has(kk)) continue;
        if (!tilePassableForGhost(g,nx,ny)) continue;
        seen.add(kk); q.push({x:nx,y:ny,d:cur.d+1});
      }
    }
    return 1e9;
  }
  const tieOrder = {U:0,L:1,D:2,R:3};
  function betterTie(d,cur){ if (!cur) return true; return tieOrder[d.name] < tieOrder[cur.name]; }

  // movement (tile-per-tick)
  function isAligned(e){ return Number.isInteger(e.x) && Number.isInteger(e.y); }

  function setDir(dx,dy){
    const nx=pac.x+dx, ny=pac.y+dy;
    if (tilePassableForPac(nx,ny)){ pac.dx=dx; pac.dy=dy; }
  }

  function movePac(){
    if (isAligned(pac)){
      const nx=pac.x+pac.dx, ny=pac.y+pac.dy;
      if (!tilePassableForPac(nx,ny)){ pac.dx=0; pac.dy=0; }
    }
    let nx=pac.x+pac.dx, ny=pac.y+pac.dy;
    // tunnel wrap (visual convenience)
    if (inTunnel(ny) && nx<0) pac.x=COLS-1;
    else if (inTunnel(ny) && nx>=COLS) pac.x=0;
    else if (tilePassableForPac(nx,ny)){
      pac.x = nx; pac.y = ny; pac.mouthPhase ^= 1;
    }
    if (Number.isInteger(pac.x) && Number.isInteger(pac.y)) eatAt(pac.x,pac.y);
  }

  function tryReleaseFromHouse(g){
    if (!g.inHouse) return;
    const need = releaseDots[g.name] ?? 0;
    if (dotsEaten >= need){
      g.leavingHouse = true; // now allowed to traverse H and cross X
    }
  }

  function stepGhost(g){
    // revive logic if eyes reached center
    if (g.eyes && g.x===13 && g.y===14){
      g.eyes=false; g.inHouse=true; g.leavingHouse=false; g.dx=0; g.dy=0;
      g.reviveTimer = performance.now() + 1000; // 1 second
      return;
    }
    // if reviving finished, exit again
    if (g.reviveTimer && performance.now() >= g.reviveTimer){
      g.reviveTimer = 0;
      g.leavingHouse = true; // leave the house after revive
    }

    // compute next move at intersections
    if (isAligned(g)){
      const dirs=[{dx:0,dy:-1,name:'U'},{dx:-1,dy:0,name:'L'},{dx:0,dy:1,name:'D'},{dx:1,dy:0,name:'R'}];
      // avoid immediate reverse first
      let choices = dirs.filter(d => !(d.dx===-g.dx && d.dy===-g.dy))
                        .filter(d => tilePassableForGhost(g, g.x+d.dx, g.y+d.dy));

      // fallback allow reverse to avoid pinning
      if (!choices.length) choices = dirs.filter(d => tilePassableForGhost(g, g.x+d.dx, g.y+d.dy));

      const mode = (g.mode==='frightened') ? 'frightened' : (g.eyes ? 'eyes' : globalMode);
      if (mode==='frightened'){
        const pick = choices[Math.floor(Math.random()*choices.length)];
        if (pick){ g.dx=pick.dx; g.dy=pick.dy; }
      } else {
        // choose by BFS distance + tie-breaking
        let best=null, bestDist=Infinity;
        for(const d of choices){
          const nx=g.x+d.dx, ny=g.y+d.dy;
          const dist = distGhost(g, nx, ny, g.target.x, g.target.y);
          if (dist<bestDist || (dist===bestDist && betterTie(d,best))){ bestDist=dist; best=d; }
        }
        if (best){ g.dx=best.dx; g.dy=best.dy; }
        else { g.dx=-g.dx; g.dy=-g.dy; }
      }
    }

    // step exactly one tile (tile-per-tick)
    const nx=g.x+g.dx, ny=g.y+g.dy;
    if (tilePassableForGhost(g,nx,ny)){
      g.x = nx; g.y = ny;
    }

    // update house/leaving flags upon crossing gate/house boundary
    if (g.leavingHouse){
      // once we are outside (not H/X) set inHouse=false and clear leaving
      const t = grid[g.y]?.[g.x];
      if (t!==HOUSE && t!==GATE){ g.inHouse=false; g.leavingHouse=false; }
    }
  }

  function moveGhosts(){
    for(const g of ghosts) tryReleaseFromHouse(g);
    for(const g of ghosts) stepGhost(g);
  }

  // collisions
  function checkCollisions(){
    for(const g of ghosts){
      if (Math.round(g.x)===Math.round(pac.x) && Math.round(g.y)===Math.round(pac.y)){
        if (g.mode==='frightened' && !g.eyes){
          score += 200; // eaten
          g.eyes = true;
          g.leavingHouse = false; // eyes should be allowed through gate/house without this, but keep state clean
          g.inHouse = false;      // eyes travel freely to center
          g.mode = 'eyes';
          g.dx=0; g.dy=0; // recalc at next intersection
        } else if (!g.eyes){
          lives--; livesEl.textContent=lives;
          if (lives<=0){ dead=true; paused=true; }
          else resetPositions();
          break;
        }
      }
    }
  }

  function resetPositions(){
    pac.x=13; pac.y=23; pac.dx=0; pac.dy=0;

    const bl=ghosts.find(g=>g.name==='blinky');
    const pi=ghosts.find(g=>g.name==='pinky');
    const inky=ghosts.find(g=>g.name==='inky');
    const cl=ghosts.find(g=>g.name==='clyde');

    bl.x=13; bl.y=11; bl.dx=1; bl.dy=0; bl.eyes=false; bl.inHouse=false; bl.leavingHouse=false; bl.reviveTimer=0;
    pi.x=14; pi.y=14; pi.dx=0; pi.dy=0; pi.eyes=false; pi.inHouse=true;  pi.leavingHouse=false; pi.reviveTimer=0;
    inky.x=13; inky.y=14; inky.dx=0; inky.dy=0; inky.eyes=false; inky.inHouse=true; inky.leavingHouse=false; inky.reviveTimer=0;
    cl.x=12; cl.y=14; cl.dx=0; cl.dy=0; cl.eyes=false; cl.inHouse=true;  cl.leavingHouse=false; cl.reviveTimer=0;

    globalMode='scatter'; cycleIndex=0; cycleTimer=cycles[0].secs*1000; modeEl.textContent=globalMode;
  }

  // drawing
  function ghostColor(g){
    if (g.eyes) return '#e2e8f0';
    if (g.mode==='frightened'){
      const tl=(frightenedUntil - performance.now())/1000;
      const flash= tl>0 && tl<=FRIGHT_FLASH_SECS && Math.floor(tl*4)%2===0;
      return flash ? '#e2e8f0' : '#1e40af';
    }
    return g.color==='red'   ? '#ef4444' :
           g.color==='pink'  ? '#f472b6' :
           g.color==='cyan'  ? '#22d3ee' :
                               '#f59e0b';
  }
  function drawGhostBody(px,py,g){
    const color=ghostColor(g), w=TILE*0.90, h=TILE*0.95;
    const left=px-w/2, right=px+w/2, top=py-h/2, headR=w/2, scallop=TILE*0.12;

    ctx.beginPath();
    ctx.arc(px, top+headR, headR, Math.PI, 0);
    ctx.lineTo(right, py+h/2 - scallop);
    const bumps=4, seg=w/bumps;
    for(let i=0;i<bumps;i++){
      const bx=right - i*seg, mid=bx - seg/2;
      ctx.quadraticCurveTo(bx - seg*0.25, py+h/2, mid, py+h/2 - scallop);
    }
    ctx.lineTo(left, py+h/2 - scallop);
    ctx.lineTo(left, top+headR);
    ctx.closePath();
    ctx.fillStyle=color; ctx.fill();

    // eyes + pupils
    const eyeSpacing=w*0.35, eyeR=TILE*0.14, pupilR=TILE*0.07;
    const offX=(g.dx||0)*TILE*0.05, offY=(g.dy||0)*TILE*0.05;
    const eyeY = top+headR*0.9;
    const lx=px-eyeSpacing/2, rx=px+eyeSpacing/2;

    ctx.fillStyle='#ffffff';
    ctx.beginPath(); ctx.arc(lx,eyeY,eyeR,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(rx,eyeY,eyeR,0,Math.PI*2); ctx.fill();

    ctx.fillStyle='#0b1220';
    ctx.beginPath(); ctx.arc(lx+offX,eyeY+offY,pupilR,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(rx+offX,eyeY+offY,pupilR,0,Math.PI*2); ctx.fill();
  }

  function draw(){
    ctx.fillStyle='#000'; ctx.fillRect(0,0,canvas.width,canvas.height);

    for(let y=0;y<ROWS;y++){
      for(let x=0;x<COLS;x++){
        const t=grid[y][x];
        const px=x*TILE, py=y*TILE;
        if (t===WALL){ ctx.fillStyle='#1e3a8a'; ctx.fillRect(px,py,TILE,TILE); }
        else if (t===DOT){ ctx.fillStyle='#e5e7eb'; ctx.beginPath(); ctx.arc(px+TILE/2,py+TILE/2,3,0,Math.PI*2); ctx.fill(); }
        else if (t===PELLET){
          const tl=(frightenedUntil - performance.now())/1000;
          const flash= tl>0 && tl<=FRIGHT_FLASH_SECS && Math.floor(tl*4)%2===0;
          ctx.fillStyle= flash ? '#fef3c7' : '#f59e0b';
          ctx.beginPath(); ctx.arc(px+TILE/2,py+TILE/2,6,0,Math.PI*2); ctx.fill();
        }
        else if (t===GATE){ ctx.fillStyle='#93c5fd'; ctx.fillRect(px,py,TILE,TILE); }
        else if (t===HOUSE){ ctx.fillStyle='#0b1220'; ctx.fillRect(px,py,TILE,TILE); }
      }
    }

    for(const g of ghosts){
      const px=g.x*TILE+TILE/2, py=g.y*TILE+TILE/2;
      drawGhostBody(px,py,g);
    }

    const mouth = pac.mouthPhase ? 0.35 : 0.15;
    const px=pac.x*TILE+TILE/2, py=pac.y*TILE+TILE/2;
    ctx.beginPath(); ctx.fillStyle='#facc15'; ctx.moveTo(px,py);
    const ang=Math.atan2(pac.dy,pac.dx)||0;
    ctx.arc(px,py,TILE*0.42, ang+mouth, ang+Math.PI*2 - mouth);
    ctx.lineTo(px,py); ctx.fill();

    if (paused || dead){
      ctx.fillStyle='rgba(0,0,0,0.6)'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#e2e8f0'; ctx.textAlign='center'; ctx.font='bold 24px system-ui';
      ctx.fillText(dead ? 'Game Over (R)' : 'Paused (P)', canvas.width/2, canvas.height/2);
    }
  }

  function updateHUD(){ scoreEl.textContent=score; modeEl.textContent=globalMode; }

  function step(){
    if (paused || dead) return;
    updateModes(16);
    ghostTargets();
    movePac();
    moveGhosts();
    checkCollisions();
    updateHUD();
    draw();
  }

  // input
  window.addEventListener('keydown', (e)=>{
    switch(e.key.toLowerCase()){
      case 'arrowleft':  setDir(-1,0); break;
      case 'arrowright': setDir(1,0);  break;
      case 'arrowup':    setDir(0,-1); break;
      case 'arrowdown':  setDir(0,1);  break;
      case 'p': paused=!paused; break;
      case 'r': restart(); break;
    }
    draw();
  });

  function restart(){
    grid = MAZE.map(r => r.split('')).map(r => r.length<COLS ? r.concat(Array(COLS - r.length).fill(' ')) : r);
    score=0; lives=3; paused=false; dead=false;
    dotsRemaining = countDots(); dotsEaten=0; frightenedUntil=0;

    const bl=ghosts.find(g=>g.name==='blinky');
    const pi=ghosts.find(g=>g.name==='pinky');
    const inky=ghosts.find(g=>g.name==='inky');
    const cl=ghosts.find(g=>g.name==='clyde');

    bl.x=13; bl.y=11; bl.dx=1; bl.dy=0; bl.eyes=false; bl.inHouse=false; bl.leavingHouse=false; bl.reviveTimer=0;
    pi.x=14; pi.y=14; pi.dx=0; pi.dy=0; pi.eyes=false; pi.inHouse=true;  pi.leavingHouse=false; pi.reviveTimer=0;
    inky.x=13; inky.y=14; inky.dx=0; inky.dy=0; inky.eyes=false; inky.inHouse=true; inky.leavingHouse=false; inky.reviveTimer=0;
    cl.x=12; cl.y=14; cl.dx=0; cl.dy=0; cl.eyes=false; cl.inHouse=true;  cl.leavingHouse=false; cl.reviveTimer=0;

    globalMode='scatter'; cycleIndex=0; cycleTimer=cycles[0].secs*1000; modeEl.textContent=globalMode;
  }

  setInterval(step, 90); // slightly slower for tile-per-tick feel
  livesEl.textContent=lives; updateHUD(); draw();
})();
