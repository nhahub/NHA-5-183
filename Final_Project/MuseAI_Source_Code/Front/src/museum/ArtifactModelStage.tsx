import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { RotateCcw, ZoomIn, ZoomOut, Rotate3D } from 'lucide-react';
import ArtifactModel from './ArtifactModel';
import { artifactDimensions } from './artifactGeometry';
import { ModelBoundary } from './NefertitiModel';
import type { Artifact, Lang } from '../data/types';

export default function ArtifactModelStage({ artifact, lang }: { artifact: Artifact; lang: Lang }) {
  const ar=lang==='ar', dimensions=artifactDimensions(artifact);
  const controls=useRef<OrbitControlsImpl>(null);
  const [ready,setReady]=useState(false), [failed,setFailed]=useState(false), [rotate,setRotate]=useState(false);
  const onReady=useCallback(()=>setReady(true),[]), onError=useCallback(()=>setFailed(true),[]);
  const fallback=<p className="model-message">{ar?'تعذر عرض المجسم. يمكنك فتح الصور الأصلية.':'3D is unavailable. You can still open the original photos.'}</p>;
  const zoom=(factor:number)=>{
    const c=controls.current; if(!c)return;
    const offset=c.object.position.clone().sub(c.target);
    offset.setLength(Math.max(c.minDistance,Math.min(c.maxDistance,offset.length()*factor)));
    c.object.position.copy(c.target).add(offset);c.update();
  };
  return <div className="artifact-model-stage">
    <div className="approximation-label">{ar?'تجسيم تقريبي من الصورة':'PHOTO-BASED 3D APPROXIMATION'}</div>
    {!ready&&!failed&&<p className="model-message">{ar?'جارٍ تجهيز العرض…':'Preparing the exhibit…'}</p>}
    <div className="artifact-model-canvas">
      {failed?fallback:<ModelBoundary fallback={fallback} onError={onError}>
        <Canvas style={{position:'absolute',inset:0}} camera={{position:[0,dimensions.height/2,3.8],fov:40}} dpr={[1,1.5]} fallback={fallback}
          onCreated={({gl})=>gl.domElement.addEventListener('webglcontextlost',onError)}>
          <color attach="background" args={['#091720']} />
          <ambientLight intensity={1.8}/>
          <directionalLight position={[3,4,5]} intensity={2} color="#ffe0ad"/>
          <directionalLight position={[-3,2,-3]} intensity={1.6} color="#8cc9df"/>
          <Suspense fallback={null}><ReadyArtifact artifact={artifact} onReady={onReady}/></Suspense>
          <OrbitControls ref={controls} target={[0,dimensions.height/2,0]} minDistance={1.6} maxDistance={6}
            enablePan={false} autoRotate={rotate} autoRotateSpeed={1.1}/>
        </Canvas>
      </ModelBoundary>}
    </div>
    <div className="artifact-model-tools">
      <button aria-label={ar?'تصغير المجسم':'Zoom out model'} onClick={()=>zoom(1.2)}><ZoomOut/></button>
      <button aria-label={ar?'تكبير المجسم':'Zoom in model'} onClick={()=>zoom(.82)}><ZoomIn/></button>
      <button aria-label={ar?'تدوير تلقائي':'Auto rotate model'} aria-pressed={rotate} onClick={()=>setRotate(v=>!v)}><Rotate3D/></button>
      <button aria-label={ar?'إعادة عرض المجسم':'Reset model view'} onClick={()=>{setRotate(false);controls.current?.reset();}}><RotateCcw/></button>
    </div>
    <p className="model-instructions">{ar?'اسحب للتدوير · مرّر أو استخدم إصبعين للتكبير':'Drag to rotate · Scroll or pinch to zoom'}</p>
  </div>;
}
function ReadyArtifact({artifact,onReady}:{artifact:Artifact;onReady:()=>void}){
  useEffect(onReady,[onReady]);return <ArtifactModel artifact={artifact} inspection/>;
}
