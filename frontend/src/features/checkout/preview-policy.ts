/** Browser defence in depth; server-side checks remain authoritative. */
export function publicPreviewBlocksOrderPlacement(preview:boolean,path:string,method='GET'):boolean {
  return preview&&method.toUpperCase()!=='GET'&&/^\/checkout\/orders(?:[/?#]|$)/i.test(path);
}
