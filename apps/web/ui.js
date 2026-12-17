export const $ = id => document.getElementById(id);
export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

const paths = {
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3Q4 12 12 21Q20 12 12 3',
  settings:'M9 4l1-2h4l1 2 3 1 2 0 2 4-2 2v2l2 2-2 4h-3l-2 1-1 2h-4l-1-2-3-1H4l-2-4 2-2v-2L2 9l2-4h3zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  mic:'M9 5a3 3 0 1 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8',
  compose:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8M17 4l3 3M9 15l1-4 9-9 3 3-9 9z',
  folderPlus:'M3 19V5h6l3 3h9v11zM12 11v6M9 14h6',
  folder:'M2 18V5h7l3 3h10v11H2zM3 10h18',
  mcp:'M4 13l9-9a3 3 0 0 1 4 4L8 17l4 4M7 10l4-4a3 3 0 0 1 4 4l-5 5M14 11l2-2a3 3 0 0 1 4 4l-7 7',
  graph:'M4 3v17h17M8 16v-5m5 5V6m5 10V9',
  cloud:'M6 18a4 4 0 1 1 0-8 6 6 0 0 1 12 0 4 4 0 1 1 0 8z',
  more:'M5 12a1 1 0 1 0 0 .01M12 12a1 1 0 1 0 0 .01M19 12a1 1 0 1 0 0 .01',

  control:"M8 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M12 11l9 5-4 1-2 4-3-10Z",
  route:"M5 8v6a3 3 0 0 0 3 3h2m-5-6h10a3 3 0 0 0 3-3M3 4h4v4H3zM16 4h4v4h-4zm-6 11h4v4h-4z",
  download:"M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4",
  panel:"M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16",
  plus:"M5 12h14M12 5v14", x:"M5 5l14 14M19 5 5 19",
  box:"M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M8 4.3l9 5",
  brain:"M12 6C12 1 5 2 6 7 2 7 2 12 4 13 1 17 6 20 7 19 8 23 12 21 12 18V6C12 1 19 2 18 7 22 7 22 12 20 13 23 17 18 20 17 19 16 23 12 21 12 18M12 9Q12 13 8 13M12 13Q12 16 15 16",
  devices:"M12 17H4q-2 0-2-2V6q0-2 2-2h13q2 0 2 2M9 17v3M6 20h6M16 9h5q1 0 1 1v10q0 1-1 1h-5q-1 0-1-1V10q0-1 1-1",
  search:"M17 10a7 7 0 1 0 0 .1M15 15l6 6",
  user:"M16 8a4 4 0 1 0 0 .1M4 21q1-6 8-6t8 6",
  moon:"M20 15A9 9 0 1 1 9 3Q6 16 20 15z",
  back:"M20 12H4l7-7M4 12l7 7",
  shield:"M12 2 4 5v6q0 6 8 11 8-5 8-11V5zM9 12l2 2 4-4",
  trash:"M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3M10 10v7M14 10v7",
  clip:"M20 11 11 20A5.7 5.7 0 0 1 3 12L13 2A4 4 0 0 1 19 8L9 18A2.1 2.1 0 0 1 6 15L15 6",
  down:"M6 9l6 6 6-6", up:"M12 20V4l-7 7M12 4l7 7",
  terminal:"M4 6l6 6-6 6M13 18h7",
  file:"M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h5",
  spark:"M10 4Q10 13 2 13 10 13 10 22 10 13 18 13 10 13 10 4zM19 2v6M16 5h6",
  stop:"M6 6h12v12H6z",
  chat:"M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6Q3 4 5 4",
  copy:"M8 8h13v13H8zM4 16H3V3h13v1",
  sun:"M17 12a5 5 0 1 0 0 .1M12 1v2M12 21v2M1 12h2M21 12h2M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2"
};
export function icon(el,name) {
  const create = tag => document.createElementNS("http://www.w3.org/2000/svg",tag);
  const svg = create("svg"), path = create("path");
  for (const [key,value] of Object.entries({viewBox:"0 0 24 24","aria-hidden":true,stroke:"currentColor",fill:name==="stop"?"currentColor":"none","stroke-width":1.75,"stroke-linecap":"round","stroke-linejoin":"round"})) svg.setAttribute(key,value);
  path.setAttribute("d",paths[name]);
  svg.append(path);
  el.querySelector(":scope > svg")?.remove();
  el.prepend(svg);
  if (el.title) el.setAttribute("aria-label",el.title);
}
export function button(name,title,fn) {
  const el = node("button",null,"icon");
  el.title=title;
  el.onclick=fn;
  icon(el,name);
  return el;
}
document.querySelectorAll("[data-icon]").forEach(el=>icon(el,el.dataset.icon));
document.querySelectorAll("[data-close]").forEach(el=>el.onclick=()=>el.closest("dialog").close());

// Draw the ribbon only on the start screen. Respect system and user motion preferences.
const art=document.querySelector("#intro canvas")
if(art) {
  const c=art.getContext("2d"),reduced=matchMedia("(prefers-reduced-motion: reduce)")
  let raf=0,last=-100
  function draw(now=0){
    if(!c)return
    const live=!reduced.matches&&localStorage.getItem('mygent.motion')!=='off'&&!document.hidden
    if(live&&art.getClientRects().length)raf=requestAnimationFrame(draw)
    if(live&&now-last<40&&now)return
    last=now
    const t=live?now/1700:0
    c.clearRect(0,0,1100,290)
    const ink=c.createLinearGradient(0,0,1100,0)
    ;["#ffb05000","#ffb05099","#fa692acc","#ec401dbb","#ff8638a0","#ffa96100"].forEach((color,i)=>ink.addColorStop(i/5,color))
    c.strokeStyle=ink
    c.lineWidth=1.7
    for(let i=0;i<62;i++){
      const r=i/61,s=Math.sin(t+r*1.7)*24,h=Math.cos(t*1.3+r)*20
      c.beginPath()
      c.moveTo(0,167+r*55+s)
      c.bezierCurveTo(285+h,168-r*165+s,305,390-r*390-h,467,165-r*31+s)
      c.bezierCurveTo(636+s,-65+r*420+h,661,76+r*144+s,808,154-r*21-h)
      c.bezierCurveTo(930,230-r*160+s,967+h,90+r*155,1100,116+r*72+h)
      c.stroke()
    }
  }
  function restart(){cancelAnimationFrame(raf);draw()}
  new IntersectionObserver(restart).observe(art)
  document.addEventListener('visibilitychange',restart)
  reduced.addEventListener('change',restart)
  const motion=$('motion')
  motion.checked=localStorage.getItem('mygent.motion')!=='off'
  motion.onchange=()=>{localStorage.setItem('mygent.motion',motion.checked?'on':'off');restart()}
  draw()
}
