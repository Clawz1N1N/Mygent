export const $ = id => document.getElementById(id);
export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

const paths = {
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

// A field of fine curves, each a blend of two ribbons.
const c = document.querySelector("canvas").getContext("2d");
if (c) {
  const ink=c.createLinearGradient(0,0,1100,0);
  ["#ffb05000","#ffb05099","#fa692acc","#ec401dbb","#ff8638a0","#ffa96100"]
    .forEach((color,i)=>ink.addColorStop(i/5,color));
  c.strokeStyle=ink;
  c.lineWidth=1.75;
  for (let i=0;i<62;i++) {
    const t=i/61;
    c.beginPath();
    c.moveTo(0,167+t*55);
    c.bezierCurveTo(285,168-t*165,305,390-t*390,467,165-t*31);
    c.bezierCurveTo(636,-65+t*420,661,76+t*144,808,154-t*21);
    c.bezierCurveTo(930,230-t*160,967,100+t*155,1100,116+t*72);
    c.stroke();
  }
}
