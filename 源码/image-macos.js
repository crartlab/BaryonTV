// Executed by the system osascript. Core Image keeps image-only tools
// available on Macs without FFmpeg or Xcode.
ObjC.import('Foundation');
ObjC.import('CoreImage');
ObjC.import('CoreGraphics');

const colorSpace=$.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB);
const orientation=$.NSDictionary.dictionaryWithObjectForKey(
  $.NSNumber.numberWithBool(true),$.kCIImageApplyOrientationProperty);
const url=file=>$.NSURL.fileURLWithPath(file);
const rect=(w,h)=>$.CGRectMake(0,0,w,h);

function readImage(file){
  const image=$.CIImage.imageWithContentsOfURLOptions(url(file),orientation);
  if(image.isNil()||!image.extent.size.width||!image.extent.size.height)throw Error('无法读取图像');
  return image;
}

function filter(name,parameters){
  const effect=$.CIFilter.filterWithName(name);
  for(const key of Object.keys(parameters)){
    const value=parameters[key];
    effect.setValueForKey(typeof value==='number'?$(value):value,key);
  }
  return effect.outputImage;
}

function resize(image,w,h,clamp=false){
  const scale=h/image.extent.size.height;
  return filter('CILanczosScaleTransform',{
    inputImage:clamp?image.imageByClampingToExtent:image,inputScale:scale,inputAspectRatio:w/(image.extent.size.width*scale)
  }).imageByCroppingToRect(rect(w,h));
}

function writeImage(image,target){
  const options=$.NSDictionary.alloc.init;
  const context=$.CIContext.contextWithOptions(options);
  const data=context.PNGRepresentationOfImageFormatColorSpaceOptions(image,$.kCIFormatRGBA8,colorSpace,options);
  if(data.isNil()||!data.writeToURLAtomically(url(target),true))throw Error('无法保存图像');
}

function applyKernel(source,extent,images){
  const inputs=$.NSMutableArray.alloc.init;
  for(const image of images)inputs.addObject(image);
  return $.CIColorKernel.kernelWithString(source).applyWithExtentArguments(extent,inputs);
}

function run(args){
  const [action,source,target]=args;
  if(action==='stitch'){
    const {width,height,slots,natural}=JSON.parse(target);
    const background=$.CIColor.colorWithRedGreenBlueAlpha(1,1,1,natural?0:1);
    let composite=$.CIImage.imageWithColor(background).imageByCroppingToRect(rect(width,height));
    for(let i=0;i<slots.length;i++){
      const {x,y,w,h,crop}=slots[i];
      let raw=readImage(args[3+i]);
      if(crop){
        const bottom=raw.extent.size.height-crop.y-crop.h;
        raw=raw.imageByCroppingToRect($.CGRectMake(crop.x,bottom,crop.w,crop.h))
          .imageByApplyingTransform($.CGAffineTransformMakeTranslation(-crop.x,-bottom));
      }
      const scaled=raw.extent.size.width===w&&raw.extent.size.height===h?raw:resize(raw,w,h,true);
      const layer=scaled.imageByApplyingTransform($.CGAffineTransformMakeTranslation(x,height-y-h));
      composite=layer.imageByCompositingOverImage(composite);
    }
    writeImage(composite,source);
    return;
  }
  const image=readImage(source),{width,height}=image.extent.size;
  if(action==='size')return JSON.stringify({width,height});
  if(action!=='fuse')throw Error('无效的图像操作');
  const [model,w,h,pw,ph,x,y]=args.slice(3).map((value,i)=>i===0?value:Number(value));
  const extent=rect(w,h), base=resize(image,w,h);
  const restored=readImage(model);
  const originalFrame=pw?resize(restored,pw,ph).imageByCroppingToRect($.CGRectMake(x,y,w,h))
    .imageByApplyingTransform($.CGAffineTransformMakeTranslation(-x,-y)):restored;
  const result=resize(originalFrame,w,h);
  // As with the FFmpeg path, only modest, locally consistent detail is
  // transferred. The original supplies base color and the entire alpha channel.
  const delta=applyKernel(`kernel vec4 differences(__sample base, __sample model) {
    vec3 change=clamp(unpremultiply(model).rgb-unpremultiply(base).rgb,-0.25,0.25);
    return vec4(change+0.5,1.0);
  }`,extent,[base,result]);
  const low=filter('CIGaussianBlur',{inputImage:delta.imageByClampingToExtent,inputRadius:1.2})
    .imageByCroppingToRect(extent);
  const output=applyKernel(`kernel vec4 finish(__sample base, __sample delta, __sample low) {
    vec3 weight=max(vec3(0.0),1.0-abs(delta.rgb-0.5)*8.0);
    vec3 detail=clamp((delta.rgb-low.rgb)*0.8*weight,-0.03137255,0.03137255);
    vec3 rgb=clamp(unpremultiply(base).rgb+detail,0.0,1.0);
    return premultiply(vec4(rgb,base.a));
  }`,extent,[base,delta,low]);
  writeImage(output,target);
}
