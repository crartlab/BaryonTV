export const klingPreview='kling-4.5-preview';
export const klingJ='kling-4.5-preview-J';
export const maxKlingImages=9;
export const chooseKlingLine='原可灵线路已停用，请在参数中选择 Preview 按秒或线路 J。';

// Shared by the editor, recipe validation and upload preflight.
export function klingIssue(model,edges,submit=false){
  if(model!==klingPreview&&model!==klingJ)return chooseKlingLine;
  let images=0,first=0,last=0;
  for(const {role} of edges){
    if(role==='image')images++;
    else if(role==='firstFrame')first++;
    else if(role==='lastFrame')last++;
    else if(role!=='prompt')return '可灵不支持视频或音频参考';
  }
  if(images&&(first||last))return '参考图与首尾帧不能混用，请统一图片用途';
  if(images>maxKlingImages)return '可灵最多接入 '+maxKlingImages+' 张参考图';
  if(first>1||last>1)return '首帧和尾帧各限一张图片';
  if(submit&&last&&!first)return '使用尾帧时请同时连接首帧';
  return '';
}

export function klingImageIssue(model,file,size){
  if(!file)return '';
  if(model===klingPreview){
    if(!/\.(jpe?g|png)$/i.test(file))return 'Preview 按秒仅支持 JPG 或 PNG 图片';
    if(size>30*1024*1024)return 'Preview 按秒每张图片不能超过 30 MB';
  }else if(!/\.(jpe?g|png|webp)$/i.test(file))return '可灵线路 J 请使用 JPG、PNG 或 WebP 图片';
  if(size===0)return '可灵图片为空';
  return '';
}
