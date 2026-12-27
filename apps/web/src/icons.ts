const paths:Record<string,string>={
  folder:'<path d="M3 7V5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2M3 9h18l-2 10H5L3 9Z"/>',
  save:'<path d="M5 3h12l4 4v14H3V3h2ZM7 3v6h10V3M7 21v-8h10v8"/>',
  undo:'<path d="M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12" transform="translate(0 -2)"/>',
  redo:'<path d="m16 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  code:'<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01"/>',
  focus:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><circle cx="12" cy="12" r="3"/>',
  grid:'<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
  copy:'<path d="M8 8h12v13H8zM16 8V3H3v13h5"/>',
  rotate:'<path d="M20 11a8 8 0 1 0-2 7m2-14v7h-7"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  fort:'<path d="M3 21V8h4V4h3v4h4V4h3v4h4v13M8 21v-6h8v6M3 12h5m8 0h5"/>',
  tower:'<path d="M6 21V7H4V3h4v3h3V3h3v3h3V3h3v4h-2v14M10 21v-5h4v5M10 10h4"/>',
  wall:'<path d="M3 21V6h4v3h3V6h4v3h3V6h4v15M3 14h18M8 9v5m8 0v7M7 14v7"/>',
  bunker:'<path d="m2 12 4-8h12l4 8v9H2v-9Zm0 0h20M9 21v-6h6v6M6 8h12"/>',
  chest:'<path d="M3 8V4h18v4M3 8h18v13H3V8ZM3 12h7m4 0h7M10 10h4v5h-4z"/>',
  cover:'<path d="M3 21V9h18v12M3 14h18M8 9V5h8v4M8 14v7m8-7v7"/>',
  camera:'<path d="M8 6l2-3h4l2 3h5v15H3V6h5Z"/><circle cx="12" cy="13" r="4"/>',
  arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>'
};
export const icon=(name:string)=>`<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]??paths.plus}</svg>`;
export const esc=(value:unknown)=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
