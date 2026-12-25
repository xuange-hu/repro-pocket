const encoder = new TextEncoder();

const crcTable = Uint32Array.from({length:256},(_,index)=>{
  let value=index;
  for(let bit=0;bit<8;bit++) value=(value&1)?0xedb88320^(value>>>1):value>>>1;
  return value>>>0;
});

function crc32(bytes){
  let value=0xffffffff;
  for(const byte of bytes) value=crcTable[(value^byte)&255]^(value>>>8);
  return (value^0xffffffff)>>>0;
}

function header(size){
  const bytes=new Uint8Array(size);
  return [bytes,new DataView(bytes.buffer)];
}

function join(parts){
  const output=new Uint8Array(parts.reduce((total,part)=>total+part.length,0));
  let offset=0;
  for(const part of parts){output.set(part,offset);offset+=part.length;}
  return output;
}

// ZIP method 0 keeps bundle contents readable and avoids runtime dependencies.
export function zipStore(entries){
  if(!Array.isArray(entries)||entries.length>65535) throw new Error('Invalid ZIP entries.');
  const localParts=[],centralParts=[],names=new Set();
  let localOffset=0,centralSize=0;
  for(const entry of entries){
    const name=entry?.name;
    if(typeof name!=='string'||!name||name.startsWith('/')||name.includes('\\')||
      name.split('/').some(part=>!part||part==='.'||part==='..')||names.has(name))
      throw new Error('Invalid or duplicate ZIP path.');
    names.add(name);
    const filename=encoder.encode(name);
    const data=entry.data instanceof Uint8Array?entry.data:encoder.encode(String(entry.data??''));
    if(filename.length>65535||data.length>0xffffffff) throw new Error('ZIP entry size limit exceeded.');
    const checksum=crc32(data);
    const [local,localView]=header(30);
    localView.setUint32(0,0x04034b50,true);localView.setUint16(4,20,true);
    localView.setUint16(6,0x800,true);localView.setUint16(8,0,true);
    localView.setUint16(10,0,true);localView.setUint16(12,33,true);
    localView.setUint32(14,checksum,true);localView.setUint32(18,data.length,true);
    localView.setUint32(22,data.length,true);localView.setUint16(26,filename.length,true);
    localParts.push(local,filename,data);
    const [central,centralView]=header(46);
    centralView.setUint32(0,0x02014b50,true);centralView.setUint16(4,20,true);
    centralView.setUint16(6,20,true);centralView.setUint16(8,0x800,true);
    centralView.setUint16(10,0,true);centralView.setUint16(12,0,true);
    centralView.setUint16(14,33,true);centralView.setUint32(16,checksum,true);
    centralView.setUint32(20,data.length,true);centralView.setUint32(24,data.length,true);
    centralView.setUint16(28,filename.length,true);centralView.setUint32(42,localOffset,true);
    centralParts.push(central,filename);
    localOffset+=local.length+filename.length+data.length;
    centralSize+=central.length+filename.length;
  }
  if(localOffset+centralSize>0xffffffff) throw new Error('ZIP size limit exceeded.');
  const [end,endView]=header(22);
  endView.setUint32(0,0x06054b50,true);endView.setUint16(8,entries.length,true);
  endView.setUint16(10,entries.length,true);endView.setUint32(12,centralSize,true);
  endView.setUint32(16,localOffset,true);
  return join([...localParts,...centralParts,end]);
}
