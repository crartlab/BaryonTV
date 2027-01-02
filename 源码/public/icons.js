export const boardMarks={
 canvas:'画布',folder:'项目',spark:'灵感',note:'文稿',image:'图像',
 clap:'分镜',video:'视频',audio:'音乐',scissors:'剪辑',star:'重点'
};
export const boardColors={
 blue:['亮蓝','#75adff'],ice:['冰青','#65dfff'],mint:['薄荷','#61deb9'],gold:['琥珀','#ffcb72'],
 coral:['珊瑚','#ff8996'],violet:['紫罗兰','#b49aff'],silver:['霜银','#c6d4e8']
};
const paths={
 star:'<path d="m12 2.8 2.92 5.9 6.52.95-4.72 4.6 1.12 6.49L12 17.67l-5.84 3.07 1.12-6.49-4.72-4.6 6.52-.95Z"/>',
 doubleClick:'<path d="m8 8 13 5-5.7 2.3L13 21Z" stroke-width="2"/><path stroke="#69baff" d="M7 2v2M2 7h2M3 3l1.6 1.6M10 4.6 11.6 3M3 11.6 4.6 10"/>',
 palette:'<path d="M12 3a9 9 0 1 0 0 18h1.6a1.8 1.8 0 0 0 1.2-3.1 2.1 2.1 0 0 1 1.4-3.7H18a3.5 3.5 0 0 0 3.2-3.6C20.8 6.4 17.1 3 12 3Z"/><circle cx="7" cy="12" r=".7"/><circle cx="10" cy="8" r=".7"/><circle cx="15" cy="8" r=".7"/>',
 stitch:'<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="M12 4v16M2.5 15l4-4 5.5 5.5M12 14l3.5-3.5 6 6"/>',
 upscale:'<path d="M11 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6M13 3h8v8M21 3l-9 9"/>',
 settings:'<path d="m10 3-.6 2.3-1.8 1L5.4 6 3.5 9.2l1.6 1.7v2.2l-1.6 1.7L5.4 18l2.2-.3 1.8 1L10 21h4l.6-2.3 1.8-1 2.2.3 1.9-3.2-1.6-1.7v-2.2l1.6-1.7L18.6 6l-2.2.3-1.8-1L14 3z"/><circle cx="12" cy="12" r="3"/>',
 dashboard:'<path d="M4.2 18a9 9 0 1 1 15.6 0H4.2zM12 14l4-5"/><circle cx="12" cy="14" r="1"/>',
 copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
 canvas:'<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
 library:'<rect x="5" y="6" width="16" height="15" rx="2"/><path d="M3 17V4a1 1 0 0 1 1-1h13M5 16l5-5 4 4 3-3 4 4"/><circle cx="16" cy="10" r="1"/>',
 note:'<path d="M4 4h16v11l-5 5H4zM15 20v-5h5M8 9h8M8 12.5h5"/>',
 image:'<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 5 5"/>',
 video:'<rect x="2.5" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
 microphone:'<rect x="8.5" y="2.5" width="7" height="12" rx="3.5"/><path d="M5 10.5a7 7 0 0 0 14 0M12 18v3.5M9 21.5h6"/>',
 waveform:'<path d="M3 10v4m4.5-9v14M12 2v20m4.5-15v10M21 9v6"/>',
 audio:'<path d="M9 17V5l11-2v12M9 8l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
 upload:'<path d="M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6"/>',
 spark:'<path d="m10.5 3 2.1 6.2 5.9 2.3-5.9 2.1-2.1 6.4-2.2-6.4-5.8-2.1 5.8-2.3zM19 2l.9 2.4L22 5.3l-2.1.8L19 8.5l-.8-2.4-2.2-.8 2.2-.9z"/>',
 select:'<path d="m5 3 14 10-7 1.5-3 6z"/>', hand:'<path d="M7.4 12V6a1.4 1.4 0 0 1 2.8 0v5-7a1.4 1.4 0 0 1 2.8 0v7-6a1.4 1.4 0 0 1 2.8 0v6-4.2a1.4 1.4 0 0 1 2.8 0v7.7c0 4-2.6 6.6-6.4 6.6-2.3 0-4-1.2-5.3-3.1l-3.4-5a1.5 1.5 0 0 1 2.3-1.8l2.4 2.5"/>',
 fit:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>', minus:'<path d="M5 12h14"/>',plus:'<path d="M12 5v14M5 12h14"/>',down:'<path d="m6 9 6 6 6-6"/>',
 unlink:'<path d="M8.5 9l-4 4a4.6 4.6 0 0 0 6.5 6.5l3.5-3.5M15.5 15l4-4A4.6 4.6 0 0 0 13 4.5L9.5 8M3 3l18 18"/>',
 magnet:'<path d="M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0zM4 8h5m6 0h5"/>',
 link:'<path d="m9.5 8 2.3-2.3a4 4 0 0 1 5.6 5.6L15 13.7m-.5 2.3-2.3 2.3a4 4 0 0 1-5.6-5.6L9 10.3m.7 4 4.6-4.6"/>',
 more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',clap:'<path d="M3 9h18v11H3zM3 9 2 5l17-4 1 4-17 4zm4-5 3 3m3-5 3 3"/>',
 check:'<path d="m4 12 5 5 11-11"/>',edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',trash:'<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m-9 0 1 14a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1l1-14M10 11v6M14 11v6"/>',exportBoard:'<path d="M12 15V3m-4 4 4-4 4 4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',importBoard:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',folder:'<path d="M3 7V4h6l2 3h10v13H3z"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',scissors:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 13 12M8 16 21 3"/>',search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>', play:'<path d="m8 4 12 8-12 8z"/>',grid:'<path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>'
};
export function icon(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||'')+'</svg>'}
