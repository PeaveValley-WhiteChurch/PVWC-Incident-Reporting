import http from "node:http";
import { createClient } from "redis";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { timingSafeEqual, randomUUID, randomBytes, scrypt, createHash, createDecipheriv } from "node:crypto";

const PORT = Number(process.env.PORT || 3000);
const ORIGIN = process.env.CORS_ORIGIN || "https://pvwc-incident-reporting.onrender.com";
const PIN = process.env.UNIT_STATUS_PIN || "";
const UNITS = ["Engine", "Tanker", "Brush Truck 1", "Brush Truck 2", "POV-1601", "POV-1605", "POV-1606", "POV-1610", "POV-1611", "POV-1613", "POV-1615", "POV-1616", "POV-1619", "POV-1622", "POV-1623", "POV-1627", "POV-1680", "POV-1682", "POV-1683"];
const STATUSES = ["Available", "On a Call", "Unavailable", "Standby", "Extended ETA", "Out Of District", "Out Of Service"];
const KEY = "pvwc:unit-status";
const CALENDAR_KEY = "pvwc:department-calendar";
const REPAIRS_KEY = "pvwc:repair-requests";
const ACTIVITY_KEY = "pvwc:app-login-activity";
const ACTIVE_CALLS_KEY = "pvwc:active-calls";
const REPAIR_PRIORITIES = ["Routine", "Needs Attention", "Urgent", "Out of Service"];
const REPAIR_STATUSES = ["Submitted", "Under Review", "Parts / Service Ordered", "In Progress", "Completed", "Declined"];
const POLICY_PIN = process.env.POLICIES_PIN || "";
// SOP contents are encrypted in the public repository; the decryption key is server-only.
let sopManual=null;
try {
 const key=Buffer.from(process.env.SOP_MANUAL_KEY || "", "hex");
 const encrypted=readFileSync(new URL("./sop-manual-v05.enc",import.meta.url));
 const decipher=createDecipheriv("aes-256-gcm",key,encrypted.subarray(0,12));
 decipher.setAuthTag(encrypted.subarray(-16));
 const data=JSON.parse(gunzipSync(Buffer.concat([decipher.update(encrypted.subarray(12,-16)),decipher.final()])).toString("utf8"));
 sopManual={html:data.html,pdf:Buffer.from(data.pdf,"base64")};
 if(!sopManual.pdf.subarray(0,5).equals(Buffer.from("%PDF-")))throw new Error("Invalid SOP PDF");
} catch { sopManual=null; console.error("Protected SOP manual unavailable"); }
const policySessions = new Map();
const policyPinMatches = candidate => {
  if (!POLICY_PIN || typeof candidate !== "string") return false;
  const a = Buffer.from(candidate), b = Buffer.from(POLICY_PIN);
  return a.length === b.length && timingSafeEqual(a, b);
};
const EVENT_TYPES = ["Meeting", "Training", "Community Event", "Fundraiser", "Maintenance", "Other"];
const attempts = new Map();
const redis = createClient({ url: process.env.REDIS_URL });
redis.on("ready", () => console.log("Key Value storage connected and ready"));
redis.on("error", err => console.error("Key Value connection error:", err));
redis.connect().catch(err => console.error("Initial Key Value connection failed:", err));

const defaultState = () => Object.fromEntries(UNITS.map(unit => [unit, { status: "Available", updatedAt: null }]));
const send = (res, code, data, origin) => {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin === ORIGIN ? ORIGIN : ORIGIN,
    "Vary": "Origin"
  });
  res.end(JSON.stringify(data));
};
const readBody = (req, maxBytes = 16384) => new Promise((resolve, reject) => {
  let raw = "";
  req.on("data", chunk => { if (raw.length <= maxBytes) raw += chunk; if (raw.length > maxBytes) reject(new Error("Request too large")); });
  req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch { reject(new Error("Invalid JSON")); } });
  req.on("error", reject);
});
const pinMatches = candidate => {
  if (!PIN || typeof candidate !== "string") return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(PIN);
  return a.length === b.length && timingSafeEqual(a, b);
};
const rateAllowed = ip => {
  const now = Date.now();
  const prior = (attempts.get(ip) || []).filter(t => now - t < 15 * 60 * 1000);
  if (prior.length >= 10) { attempts.set(ip, prior); return false; }
  prior.push(now); attempts.set(ip, prior); return true;
};
// Each vault is addressed by a high-entropy capability, not the public unit number.
const DRAFT_MAX = 960000;
const DRAFT_CAS = `
local saved=redis.call('GET',KEYS[1])
local revision=0
if saved then revision=cjson.decode(saved).revision end
if revision~=tonumber(ARGV[1]) then return 0 end
redis.call('SET',KEYS[1],ARGV[2])
return 1
`;
async function handleDraftVault(req,res,origin){
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"},origin);
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed"},origin);
 if(!redis.isReady)return send(res,503,{error:"Draft storage is starting. Try again shortly."},origin);
 const token=(req.headers.authorization||"").replace(/^Bearer /i,"");
 if(!/^[a-f0-9]{64}$/.test(token))return send(res,401,{error:"A valid sync key is required."},origin);
 try{
  const body=await readBody(req,DRAFT_MAX+2048);
  if(!body||typeof body!=="object"||!UNITS.includes("POV-"+body.unitNumber))return send(res,400,{error:"Invalid member number."},origin);
  const key="pvwc:encrypted-drafts:v1:"+body.unitNumber+":"+createHash("sha256").update(token).digest("hex");
  if(body.action==="get"){
   const saved=await redis.get(key);
   return send(res,200,saved?JSON.parse(saved):{revision:0,blob:null},origin);
  }
  if(body.action!=="put"||!Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=Number.MAX_SAFE_INTEGER||typeof body.blob!=="string"||body.blob.length<40||body.blob.length>DRAFT_MAX||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(body.blob))
   return send(res,400,{error:"Invalid encrypted draft update."},origin);
  if(body.revision===0&&!rateAllowed("draft-create:"+(req.headers["x-forwarded-for"]?.split(",")[0]?.trim()||req.socket.remoteAddress||"unknown")))return send(res,429,{error:"Too many new vaults. Try again later."},origin);
  const next={revision:body.revision+1,blob:body.blob};
  const changed=await redis.eval(DRAFT_CAS,{keys:[key],arguments:[String(body.revision),JSON.stringify(next)]});
  if(Number(changed)!==1)return send(res,409,{error:"Drafts changed on another device. Refresh and try again."},origin);
  return send(res,200,{revision:next.revision},origin);
 }catch{return send(res,503,{error:"Unable to access encrypted draft storage. Try again shortly."},origin);}
}
const MANUAL_META="pvwc:operation-manuals:meta:v1";
const MANUAL_PDFS="pvwc:operation-manuals:pdf:v1";
const MANUAL_BYTES="pvwc:operation-manuals:bytes:v1";
const MAX_MANUAL_BYTES=2*1024*1024;
const MAX_MANUAL_BASE64=4*Math.ceil(MAX_MANUAL_BYTES/3);
// Cap aggregate encoded PDF storage so uploads cannot crowd out operational data.
const MANUAL_ADD=`
local used=tonumber(redis.call('GET',KEYS[3]) or '0')
if redis.call('HLEN',KEYS[1])>=40 or used+string.len(ARGV[3])>8388608 then return 0 end
redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])
redis.call('HSET',KEYS[2],ARGV[1],ARGV[3])
redis.call('SET',KEYS[3],used+string.len(ARGV[3]))
return 1
`;
const MANUAL_DELETE=`
local pdf=redis.call('HGET',KEYS[2],ARGV[1])
if not pdf then return 0 end
local used=tonumber(redis.call('GET',KEYS[3]) or '0')
redis.call('HDEL',KEYS[1],ARGV[1])
redis.call('HDEL',KEYS[2],ARGV[1])
redis.call('SET',KEYS[3],math.max(0,used-string.len(pdf)))
return 1
`;
async function handleOperationManuals(req,res,origin,url){
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed"},origin);
 if(!redis.isReady)return send(res,503,{error:"Manual storage is starting. Try again shortly."},origin);
 const root="/api/operation-manuals";
 const id=url.pathname.startsWith(root+"/")?url.pathname.slice(root.length+1):"";
 const validId=value=>typeof value==="string"&&/^[a-f0-9-]{36}$/.test(value);
 try{
  if(req.method==="GET"&&id){
   if(!validId(id))return send(res,404,{error:"Manual not found."},origin);
   const [meta,pdf]=await Promise.all([redis.hGet(MANUAL_META,id),redis.hGet(MANUAL_PDFS,id)]);
   if(!meta||!pdf)return send(res,404,{error:"Manual not found."},origin);
   const item=JSON.parse(meta),bytes=Buffer.from(pdf,"base64");
   const fileName=(item.title.replace(/[^a-zA-Z0-9 _-]/g,"").trim()||"PVWC-manual").slice(0,90)+".pdf";
   res.writeHead(200,{"Content-Type":"application/pdf","Content-Length":bytes.length,"Content-Disposition":(url.searchParams.get("download")==="1"?"attachment":"inline")+'; filename="'+fileName+'"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin"});
   return res.end(bytes);
  }
  if(req.method==="GET"&&!id){
   const manuals=(await redis.hVals(MANUAL_META)).map(raw=>JSON.parse(raw)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
   return send(res,200,{manuals},origin);
  }
  if(req.method!=="POST"||id)return send(res,405,{error:"Method not allowed."},origin);
  const body=await readBody(req,MAX_MANUAL_BASE64+4096);
  if(!body||typeof body!=="object")return send(res,400,{error:"Invalid request."},origin);
  const ip=req.headers["x-forwarded-for"]?.split(",")[0]?.trim()||req.socket.remoteAddress||"unknown";
  if(!pinMatches(body.pin)){
   if(!rateAllowed("operation-manuals:"+ip))return send(res,429,{error:"Too many incorrect attempts. Try again later."},origin);
   return send(res,401,{error:"Incorrect department passcode."},origin);
  }
  if(body.action==="verify")return send(res,200,{success:true},origin);
  if(body.action==="add"){
   const title=typeof body.title==="string"?body.title.trim():"";
   const pdf=body.pdf;
   if(!title||title.length>100||/[\u0000-\u001f\u007f]/.test(title)||typeof pdf!=="string"||pdf.length>MAX_MANUAL_BASE64||pdf.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(pdf))
    return send(res,400,{error:"Enter a valid title and a PDF up to 2 MB."},origin);
   const bytes=Buffer.from(pdf,"base64");
   if(bytes.toString("base64")!==pdf||bytes.length<8||bytes.length>MAX_MANUAL_BYTES||bytes.subarray(0,5).toString()!=="%PDF-"||!bytes.subarray(-1024).toString().includes("%%EOF"))return send(res,400,{error:"Choose a complete PDF document (maximum 2 MB)."},origin);
   const item={id:randomUUID(),title,size:bytes.length,createdAt:new Date().toISOString()};
   const ok=await redis.eval(MANUAL_ADD,{keys:[MANUAL_META,MANUAL_PDFS,MANUAL_BYTES],arguments:[item.id,JSON.stringify(item),pdf]});
   if(Number(ok)!==1)return send(res,409,{error:"Shared manual storage is full. Remove unused manuals before adding more."},origin);
   return send(res,201,{id:item.id},origin);
  }
  if(body.action==="delete"&&validId(body.id)){
   const ok=await redis.eval(MANUAL_DELETE,{keys:[MANUAL_META,MANUAL_PDFS,MANUAL_BYTES],arguments:[body.id]});
   return Number(ok)===1?send(res,200,{success:true},origin):send(res,404,{error:"Manual not found."},origin);
  }
  return send(res,400,{error:"Invalid manual action."},origin);
 }catch(e){
  return send(res,e.message==="Request too large"?413:e.message==="Invalid JSON"?400:503,{error:e.message==="Request too large"?"PDF upload exceeds the limit.":e.message==="Invalid JSON"?"Invalid request.":"Unable to access shared manual storage. Try again shortly."},origin);
 }
}


const MEMBER_NUMBERS=UNITS.filter(unit=>unit.startsWith("POV-")).map(unit=>unit.slice(4));
const memberKey=unit=>"pvwc:member-access:v1:"+unit;
const sessionKey=token=>"pvwc:member-session:v1:"+createHash("sha256").update(token).digest("hex");
const memberAttemptKey=unit=>"pvwc:member-attempt:v1:unit:"+unit;
const isPersonalPin=pin=>typeof pin==="string"&&/^\d{4}$/.test(pin);
const hashText=text=>createHash("sha256").update(text).digest("hex");
const safeEqual=(a,b)=>typeof a==="string"&&typeof b==="string"&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const derivePin=(pin,salt)=>new Promise((resolve,reject)=>scrypt(pin,salt,32,(error,key)=>error?reject(error):resolve(key.toString("hex"))));
const freshPin=async pin=>{const salt=randomBytes(16).toString("hex");return {salt,pinHash:await derivePin(pin,salt)};};
const parseMember=raw=>raw?JSON.parse(raw):{enabled:true,version:"",pinHash:null,salt:null,enrollmentHash:null,enrollmentExpires:0};
const memberSummary=(unit,record)=>({unitNumber:unit,enabled:record.enabled!==false,hasPin:!!record.pinHash,enrollmentPending:!!record.enrollmentHash&&record.enrollmentExpires>Date.now()});
// Atomic compare-and-set prevents a redeemed enrollment code or reset PIN from being reused.
const MEMBER_CAS=`
local current=redis.call('GET',KEYS[1]) or ''
if current~=ARGV[1] then return 0 end
redis.call('SET',KEYS[1],ARGV[2])
return 1
`;
const MEMBER_RATE=`
local count=redis.call('INCR',KEYS[1])
if count==1 then redis.call('EXPIRE',KEYS[1],900) end
return count
`;
const MEMBER_LOG=`
local old=redis.call('GET',KEYS[1])
local entries={}
if old then local ok,decoded=pcall(cjson.decode,old); if ok and type(decoded)=='table' then entries=decoded end end
table.insert(entries,1,cjson.decode(ARGV[1]))
while #entries>1000 do table.remove(entries) end
redis.call('SET',KEYS[1],cjson.encode(entries))
return 1
`;
const memberCas=async(unit,raw,record)=>Number(await redis.eval(MEMBER_CAS,{keys:[memberKey(unit)],arguments:[raw||"",JSON.stringify(record)]}))===1;
async function memberSessionRecord(token){
 if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token))return null;
 const raw=await redis.get(sessionKey(token));if(!raw)return null;
 const session=JSON.parse(raw);
 if(!MEMBER_NUMBERS.includes(session.unitNumber))return null;
 const record=parseMember(await redis.get(memberKey(session.unitNumber)));
 if(record.enabled===false||!record.pinHash||record.version!==session.version)return null;
 return session;
}
async function memberLoginResponse(res,origin,unit,record){
 const token=randomBytes(32).toString("hex");
 await redis.set(sessionKey(token),JSON.stringify({unitNumber:unit,version:record.version}),{EX:12*60*60});
 await redis.eval(MEMBER_LOG,{keys:[ACTIVITY_KEY],arguments:[JSON.stringify({unitNumber:unit,loggedAt:new Date().toISOString()})]});
 await redis.del(memberAttemptKey(unit));
 return send(res,201,{success:true,unitNumber:unit,token},origin);
}
async function handleMemberAccess(body,ip,res,origin){
 const action=body.action;
 const unit=typeof body.unitNumber==="string"?body.unitNumber.trim().replace(/^POV-/i,""):"";
 if(action==="session"){
  const session=await memberSessionRecord(body.token);
  return session?send(res,200,{success:true,unitNumber:session.unitNumber},origin):send(res,401,{error:"Your session has expired or access was changed. Sign in again."},origin);
 }
 if(action==="logout"){
  if(typeof body.token==="string"&&/^[a-f0-9]{64}$/.test(body.token))await redis.del(sessionKey(body.token));
  return send(res,200,{success:true},origin);
 }
 if(action==="login"||action==="enroll"){
  if(!MEMBER_NUMBERS.includes(unit))return send(res,400,{error:"Select a valid department unit number."},origin);
  const counts=await Promise.all([redis.eval(MEMBER_RATE,{keys:[memberAttemptKey(unit)],arguments:[]}),redis.eval(MEMBER_RATE,{keys:["pvwc:member-attempt:v1:ip:"+hashText(ip)],arguments:[]})]);
  if(Number(counts[0])>10||Number(counts[1])>40)return send(res,429,{error:"Too many sign-in attempts. Try again in 15 minutes or contact leadership."},origin);
  const raw=await redis.get(memberKey(unit)),record=parseMember(raw);
  if(record.enabled===false)return send(res,403,{error:"Member access is disabled. Contact department leadership."},origin);
  if(!isPersonalPin(body.personalPin))return send(res,400,{error:"Enter a four-digit personal PIN."},origin);
  if(action==="login"){
   if(!record.pinHash)return send(res,401,{error:"Personal PIN not set. Ask leadership for a PIN or enrollment code."},origin);
   if(!safeEqual(await derivePin(body.personalPin,record.salt),record.pinHash))return send(res,401,{error:"Incorrect personal PIN."},origin);
   return memberLoginResponse(res,origin,unit,record);
  }
  const code=typeof body.code==="string"?body.code.trim().toUpperCase().replace(/[-\s]/g,""):"";
  if(!/^[A-F0-9]{16}$/.test(code)||!record.enrollmentHash||record.enrollmentExpires<=Date.now()||!safeEqual(hashText(code),record.enrollmentHash))return send(res,401,{error:"Invalid, used, or expired enrollment code. Ask leadership for a new code."},origin);
  if(pinMatches(body.personalPin))return send(res,400,{error:"Choose a personal PIN different from the department admin passcode."},origin);
  const next={...record,...await freshPin(body.personalPin),version:randomUUID(),enrollmentHash:null,enrollmentExpires:0};
  if(!await memberCas(unit,raw,next))return send(res,409,{error:"Access changed. Request a new enrollment code."},origin);
  return memberLoginResponse(res,origin,unit,next);
 }
 if(!["members","set-pin","issue-code","set-enabled"].includes(action))return send(res,400,{error:"Invalid activity action."},origin);
 if(!pinMatches(body.pin)){
  if(!rateAllowed("member-admin:"+ip))return send(res,429,{error:"Too many incorrect attempts. Try again later."},origin);
  return send(res,401,{error:"Incorrect department passcode."},origin);
 }
 if(action==="members"){
  const members=await Promise.all(MEMBER_NUMBERS.map(async unit=>memberSummary(unit,parseMember(await redis.get(memberKey(unit))))));
  return send(res,200,{members},origin);
 }
 if(!MEMBER_NUMBERS.includes(unit))return send(res,400,{error:"Select a valid department unit number."},origin);
 const raw=await redis.get(memberKey(unit)),record=parseMember(raw);
 let next={...record,version:randomUUID()},code=null;
 if(action==="set-pin"){
  if(!isPersonalPin(body.personalPin)||pinMatches(body.personalPin))return send(res,400,{error:"Enter a four-digit personal PIN different from the department passcode."},origin);
  next={...next,...await freshPin(body.personalPin),enrollmentHash:null,enrollmentExpires:0};
 }else if(action==="issue-code"){
  if(record.enabled===false)return send(res,400,{error:"Enable member access before issuing an enrollment code."},origin);
  code=randomBytes(8).toString("hex").toUpperCase();
  next={...next,enrollmentHash:hashText(code),enrollmentExpires:Date.now()+24*60*60*1000};
  // Existing PIN remains valid until the member redeems the new code.
  next.version=record.version;
 }else{
  if(typeof body.enabled!=="boolean")return send(res,400,{error:"Invalid access status."},origin);
  next.enabled=body.enabled;
  if(!body.enabled){next.enrollmentHash=null;next.enrollmentExpires=0;}
 }
 if(!await memberCas(unit,raw,next))return send(res,409,{error:"Member changed. Refresh and retry."},origin);
 await redis.del(memberAttemptKey(unit));
 return send(res,200,{member:memberSummary(unit,next),...(code?{code,expiresAt:new Date(next.enrollmentExpires).toISOString()}: {})},origin);
}


const SCBA_HASH="pvwc:scba-inventory:v1";
const SCBA_IDS=[...Array.from({length:18},(_,i)=>"S"+String(i+1).padStart(2,"0")),...Array.from({length:12},(_,i)=>"D"+String(i+1).padStart(2,"0"))];
const SCBA_STATUSES=["NOT VERIFIED","FULL","NEEDS FILLED","OUT OF SERVICE","NEEDS INSPECTION","MISSING","IN USE"];
const SCBA_LOCATIONS=["Unassigned","Engine","Tanker","Station","POV",...UNITS.filter(unit=>unit.startsWith("POV-"))];
const SCBA_CAS="local current=redis.call('HGET',KEYS[1],ARGV[1]); local revision=''; if current then revision=cjson.decode(current).revision end; if revision~=ARGV[2] then return 0 end; redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]); return 1";
function validScbaDate(value){
 if(value==="")return true;
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+"T12:00:00Z");
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const today=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value&&value>="1900-01-01"&&value<=today.year+"-"+today.month+"-"+today.day;
}
async function readScba(){
 const stored=await redis.hGetAll(SCBA_HASH);
 return SCBA_IDS.map(id=>{
  const raw=stored[id];if(!raw)return {id,status:"NOT VERIFIED",location:"Unassigned",lastFilled:"",airpack:null,revision:"",updatedAt:null};
  const value=JSON.parse(raw);
  if(!SCBA_STATUSES.includes(value.status)||!SCBA_LOCATIONS.includes(value.location)||typeof value.lastFilled!=="string"||typeof value.revision!=="string")throw new Error("Invalid inventory record");
  return {id,status:value.status,location:value.location,lastFilled:value.lastFilled,airpack:typeof value.airpack==="boolean"?value.airpack:null,revision:value.revision,updatedAt:value.updatedAt};
 });
}
async function handleScba(req,res,origin){
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed."},origin);
 if(!redis.isReady)return send(res,503,{error:"Shared inventory storage is starting. Try again shortly."},origin);
 try{
  const member=await memberSessionRecord((req.headers.authorization||"").replace(/^Bearer\s+/i,""));
  if(!member)return send(res,401,{error:"Member sign-in required."},origin);
  if(req.method==="GET")return send(res,200,{tanks:await readScba()},origin);
  if(req.method!=="POST")return send(res,405,{error:"Method not allowed."},origin);
  let body;
  try{body=await readBody(req,2048);}catch{return send(res,400,{error:"Invalid inventory request."},origin);}
  if(!body||typeof body!=="object"||Array.isArray(body))return send(res,400,{error:"Invalid inventory request."},origin);
  const ip=req.headers["x-forwarded-for"]?.split(",")[0]?.trim()||req.socket.remoteAddress||"unknown";
  if(!pinMatches(body.pin)){
   if(!rateAllowed("scba:"+ip))return send(res,429,{error:"Too many incorrect attempts. Try again later."},origin);
   return send(res,401,{error:"Incorrect department passcode."},origin);
  }
  if(body.action==="verify")return send(res,200,{success:true},origin);
  if(body.action!=="update"||!SCBA_IDS.includes(body.id)||!SCBA_STATUSES.includes(body.status)||!SCBA_LOCATIONS.includes(body.location)||!validScbaDate(body.lastFilled)||(body.airpack!==undefined&&body.airpack!==null&&typeof body.airpack!=="boolean")||typeof body.revision!=="string"||!(/^(?:[a-f0-9-]{36})?$/.test(body.revision)))return send(res,400,{error:"Select a valid cylinder, status, location, and past or current fill date."},origin);
  // Older app versions omit airpack; retain the recorded setup in that case.
  let airpack=body.airpack;
  if(airpack===undefined){const previous=await redis.hGet(SCBA_HASH,body.id);const setup=previous?JSON.parse(previous).airpack:null;airpack=typeof setup==="boolean"?setup:null;}
  const record={status:body.status,location:body.location,lastFilled:body.lastFilled,airpack,revision:randomUUID(),updatedAt:new Date().toISOString()};
  const changed=await redis.eval(SCBA_CAS,{keys:[SCBA_HASH],arguments:[body.id,body.revision,JSON.stringify(record)]});
  if(Number(changed)!==1)return send(res,409,{error:"This cylinder changed on another device. Refresh and retry."},origin);
  return send(res,200,{success:true,tanks:await readScba()},origin);
 }catch{return send(res,503,{error:"Unable to access shared SCBA inventory. Try again shortly."},origin);}
}

// Department-owned equipment register; no incident or patient information is accepted.
const INVENTORY_HASH="pvwc:equipment-register:v1";
const INVENTORY_CATEGORIES=["Turnout Gear","Wildland Gear","Communications","SCBA / PPE","Hand Tools","Traffic / Scene Safety","Lighting / Power","Ventilation","Water Supply / Hose","Nozzles / Appliances","Detection / Monitoring","Medical Equipment","Other"];
const INVENTORY_STATES=["Not verified","In service","Out of service","Damaged","Needs repair","Needs replacement","Needs inspection","Missing","Retired"];
const INVENTORY_LOCATIONS=["Unassigned","Member possession","Station","Repair / vendor","Unknown",...UNITS];
const INVENTORY_FIELDS=["category","name","assetTag","serial","makeModel","size","quantity","radioMic","assignee","location","compartment","status","issuedDate","checkedDate","returnedDate"];
const inventoryText=(value,max)=>typeof value==="string"&&value.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
const inventoryUuid=value=>typeof value==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
// The object and its history are committed together; no lost updates across admins.
const INVENTORY_CAS=`
local current=redis.call('HGET',KEYS[1],ARGV[1])
if (current or '')~=ARGV[2] then return 0 end
if not current and redis.call('HLEN',KEYS[1])>=2500 then return -1 end
redis.call('HSET',KEYS[1],ARGV[1],ARGV[3])
return 1`;
function validateInventoryItem(item){
 if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).some(key=>!INVENTORY_FIELDS.includes(key)))return false;
 return INVENTORY_CATEGORIES.includes(item.category)&&INVENTORY_STATES.includes(item.status)&&INVENTORY_LOCATIONS.includes(item.location)
 &&inventoryText(item.name,100)&&!!item.name.trim()&&inventoryText(item.assetTag,60)&&inventoryText(item.serial,90)&&inventoryText(item.makeModel,100)&&inventoryText(item.size,80)&&inventoryText(item.compartment,100)
 &&Number.isSafeInteger(item.quantity)&&item.quantity>=1&&item.quantity<=1000&&["Not applicable","With mic","Without mic","Not recorded"].includes(item.radioMic)
 &&(item.assignee===""||MEMBER_NUMBERS.includes(item.assignee))&&(item.location!=="Member possession"||item.assignee!=="")
 &&[item.issuedDate,item.checkedDate,item.returnedDate].every(validScbaDate);
}
async function handleEquipmentInventory(req,res,origin){
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed."},origin);
 if(req.method!=="POST")return send(res,405,{error:"Admin access required."},origin);
 if(!redis.isReady)return send(res,503,{error:"Shared inventory storage is starting. Try again shortly."},origin);
 try{
  const member=await memberSessionRecord((req.headers.authorization||"").replace(/^Bearer\s+/i,""));
  if(!member)return send(res,401,{error:"Member sign-in required."},origin);
  let body;try{body=await readBody(req,8192);}catch{return send(res,400,{error:"Invalid inventory request."},origin);}
  if(!body||typeof body!=="object"||Array.isArray(body))return send(res,400,{error:"Invalid inventory request."},origin);
  const attemptKey="pvwc:equipment-admin-attempt:v1:"+member.unitNumber;
  const count=await redis.eval(MEMBER_RATE,{keys:[attemptKey],arguments:[]});
  if(Number(count)>10)return send(res,429,{error:"Too many incorrect attempts. Try again later."},origin);
  if(!pinMatches(body.pin))return send(res,403,{error:"Incorrect department admin passcode."},origin);
  await redis.del(attemptKey);
  if(body.action==="list"){
   const records=(await redis.hVals(INVENTORY_HASH)).map(raw=>JSON.parse(raw));
   return send(res,200,{records});
  }
  if(body.action!=="save"||!validateInventoryItem(body.item)||typeof body.revision!=="string"||typeof body.id!=="string"||(!body.id&&body.revision!=="")||(body.id&&(!inventoryUuid(body.id)||!inventoryUuid(body.revision))))return send(res,400,{error:"Enter valid equipment details, location, condition and dates."},origin);
  const id=body.id||randomUUID(),raw=await redis.hGet(INVENTORY_HASH,id),previous=raw?JSON.parse(raw):null;
  if((body.id&&!previous)||(previous&&previous.revision!==body.revision))return send(res,409,{error:"This record changed on another device. Refresh and reopen it."},origin);
  const item=Object.fromEntries(INVENTORY_FIELDS.map(key=>[key,typeof body.item[key]==="string"?body.item[key].trim():body.item[key]]));
  const now=new Date().toISOString(),changes=[];
  if(!previous)changes.push("Added");
  else{
   if(item.assignee!==previous.assignee||item.location!==previous.location||item.compartment!==previous.compartment||item.issuedDate!==previous.issuedDate)changes.push("Assignment / location");
   if(item.checkedDate!==previous.checkedDate)changes.push("Inspection");
   if(item.returnedDate!==previous.returnedDate)changes.push("Return");
   if(item.status!==previous.status)changes.push("Condition / service status");
   if(INVENTORY_FIELDS.some(k=>!["assignee","location","compartment","issuedDate","checkedDate","returnedDate","status"].includes(k)&&item[k]!==previous[k]))changes.push("Equipment details");
   if(!changes.length)changes.push("Verified / saved");
  }
  const history=[...(previous?.history||[]),{at:now,by:member.unitNumber,action:changes.join(" • "),item}];
  const record={...item,id,revision:randomUUID(),updatedAt:now,updatedBy:member.unitNumber,history};
  const changed=Number(await redis.eval(INVENTORY_CAS,{keys:[INVENTORY_HASH],arguments:[id,raw||"",JSON.stringify(record)]}));
  if(changed===-1)return send(res,409,{error:"Inventory record capacity reached. Contact department administration."},origin);
  if(changed!==1)return send(res,409,{error:"This record changed on another device. Refresh and reopen it."},origin);
  return send(res,200,{record},origin);
 }catch{return send(res,503,{error:"Unable to access shared equipment inventory. Try again shortly."},origin);}
}

const TRAIN_DOCS="pvwc:training:documents:v1", TRAIN_PDFS="pvwc:training:pdfs:v1", TRAIN_BYTES="pvwc:training:bytes:v1", TRAIN_RECORDS="pvwc:training:records:v1";
const TRAIN_CATEGORIES=["Fire Operations","Wildland","Apparatus / Pump Operations","SCBA / PPE","EMS / First Aid","Rescue / Vehicle Extrication","Incident Command / Safety","Department Orientation","Other"];
const trainUuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const trainText=(v,max)=>typeof v==="string"&&!!v.trim()&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const trainList=async key=>(await redis.hVals(key)).map(JSON.parse);
// Built-in instructional drafts are versioned alongside the app, not written into shared inventory.
let TRAIN_STARTER=[];
try{
 const entries=JSON.parse(readFileSync(new URL("./training/catalog.json",import.meta.url),"utf8"));
 TRAIN_STARTER=entries.filter(d=>trainUuid(d.id)&&["material","guide"].includes(d.kind)&&TRAIN_CATEGORIES.includes(d.category)&&/^PVWC-[0-9]{2}-[a-z-]+-(?:member|instructor)\.pdf$/.test(d.file)&&/^PVWC-[0-9]{2}-[a-z-]+-visual\.gif$/.test(d.visualFile));
}catch{console.error("Starter training catalog unavailable");}
const starterPublic=d=>({id:d.id,title:d.title,category:d.category,kind:d.kind,size:d.size,createdAt:d.createdAt,bundled:true,visual:true,minutes:d.minutes,courseTitle:d.courseTitle});
const trainingDocuments=async()=>[...TRAIN_STARTER.map(starterPublic),...await trainList(TRAIN_DOCS)];
const sortTrainingRecords=items=>items.sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));
const TRAIN_DELETE="local current=redis.call('HGET',KEYS[1],ARGV[1]); if not current or current~=ARGV[2] then return 0 end; return redis.call('HDEL',KEYS[1],ARGV[1])";
async function handleTraining(req,res,origin,url){
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed."},origin);
 if(!redis.isReady)return send(res,503,{error:"Shared training storage is starting. Try again shortly."},origin);
 try{
  const member=await memberSessionRecord((req.headers.authorization||"").replace(/^Bearer\s+/i,""));
  if(!member)return send(res,401,{error:"Member sign-in required."},origin);
  const path=url.pathname, root="/api/training";
  if(req.method==="GET"&&path.startsWith(root+"/")){
   const parts=path.slice(root.length+1).split("/"),id=parts[0],visual=parts.length===2&&parts[1]==="visual";
   if(!trainUuid(id)||(parts.length!==1&&!visual))return send(res,404,{error:"Training document not found."},origin);
   const bundled=TRAIN_STARTER.find(item=>item.id===id);
   if(bundled){
    const file=visual?bundled.visualFile:bundled.file,bytes=readFileSync(new URL("./training/"+file,import.meta.url));
    res.writeHead(200,{"Content-Type":visual?"image/gif":"application/pdf","Content-Length":bytes.length,"Content-Disposition":(visual?"inline":"attachment")+'; filename="'+file+'"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin"});
    return res.end(bytes);
   }
   if(visual)return send(res,404,{error:"Visual walkthrough not found."},origin);
   const [meta,pdf]=await Promise.all([redis.hGet(TRAIN_DOCS,id),redis.hGet(TRAIN_PDFS,id)]);
   if(!meta||!pdf)return send(res,404,{error:"Training document not found."},origin);
   const item=JSON.parse(meta),bytes=Buffer.from(pdf,"base64"),filename=(item.title.replace(/[^a-zA-Z0-9 _-]/g,"").trim()||"PVWC-training")+".pdf";
   res.writeHead(200,{"Content-Type":"application/pdf","Content-Length":bytes.length,"Content-Disposition":'attachment; filename="'+filename+'"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin"});
   return res.end(bytes);
  }
  if(path!==root)return send(res,404,{error:"Not found."},origin);
  if(req.method==="GET"){
   const [documents,records]=await Promise.all([trainingDocuments(),trainList(TRAIN_RECORDS)]);
   const own=sortTrainingRecords(records.filter(r=>r.attendees.includes(member.unitNumber))).map(({id,title,category,date,minutes,instructor})=>({id,title,category,date,minutes,instructor}));
   return send(res,200,{documents,records:own},origin);
  }
  if(req.method!=="POST")return send(res,405,{error:"Method not allowed."},origin);
  let body;try{body=await readBody(req,MAX_MANUAL_BASE64+4096);}catch(e){return send(res,e.message==="Request too large"?413:400,{error:"Invalid training request or file too large."},origin);}
  if(!body||typeof body!=="object"||Array.isArray(body))return send(res,400,{error:"Invalid training request."},origin);
  const attemptKey="pvwc:training-admin-attempt:v1:"+member.unitNumber;
  const count=await redis.eval(MEMBER_RATE,{keys:[attemptKey],arguments:[]});
  if(Number(count)>10)return send(res,429,{error:"Too many attempts. Try again in 15 minutes."},origin);
  if(!pinMatches(body.pin))return send(res,403,{error:"Incorrect department admin passcode."},origin);
  await redis.del(attemptKey);
  if(body.action==="list"){
   const [documents,records]=await Promise.all([trainingDocuments(),trainList(TRAIN_RECORDS)]);
   return send(res,200,{documents,records:sortTrainingRecords(records)},origin);
  }
  if(body.action==="add-document"){
   const {title,category,kind,pdf}=body;
   if(!trainText(title,100)||!TRAIN_CATEGORIES.includes(category)||!["material","guide"].includes(kind)||typeof pdf!=="string"||pdf.length>MAX_MANUAL_BASE64||pdf.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(pdf))
    return send(res,400,{error:"Enter a title, category and PDF up to 2 MB."},origin);
   const bytes=Buffer.from(pdf,"base64");
   if(bytes.toString("base64")!==pdf||bytes.length<8||bytes.length>MAX_MANUAL_BYTES||bytes.subarray(0,5).toString()!=="%PDF-"||!bytes.subarray(-1024).toString().includes("%%EOF"))return send(res,400,{error:"Choose a complete PDF up to 2 MB."},origin);
   const item={id:randomUUID(),title:title.trim(),category,kind,size:bytes.length,createdAt:new Date().toISOString(),createdBy:member.unitNumber};
   const ok=await redis.eval(MANUAL_ADD,{keys:[TRAIN_DOCS,TRAIN_PDFS,TRAIN_BYTES],arguments:[item.id,JSON.stringify(item),pdf]});
   return Number(ok)===1?send(res,201,{item},origin):send(res,409,{error:"Training document storage is full. Remove an unused PDF first."},origin);
  }
  if(body.action==="delete-document"&&trainUuid(body.id)){
   const ok=await redis.eval(MANUAL_DELETE,{keys:[TRAIN_DOCS,TRAIN_PDFS,TRAIN_BYTES],arguments:[body.id]});
   return Number(ok)===1?send(res,200,{success:true},origin):send(res,404,{error:"Training document not found."},origin);
  }
  if(body.action==="save-record"||body.action==="delete-record"){
   // Only structured training and attendance information is persisted. No patient or incident narrative fields.
   const edit=!!body.id;
   if(typeof body.id!=="string"||typeof body.revision!=="string"||(edit&&(!trainUuid(body.id)||!trainUuid(body.revision)))||(!edit&&body.revision!==""))return send(res,400,{error:"Invalid training record."},origin);
   const id=body.id||randomUUID(),raw=await redis.hGet(TRAIN_RECORDS,id),previous=raw?JSON.parse(raw):null;
   if((edit&&!previous)||(previous&&previous.revision!==body.revision))return send(res,409,{error:"Record changed. Refresh before editing."},origin);
   if(body.action==="delete-record"){
    if(!previous)return send(res,404,{error:"Record not found."},origin);
    const ok=await redis.eval(TRAIN_DELETE,{keys:[TRAIN_RECORDS],arguments:[id,raw]});
    return Number(ok)===1?send(res,200,{success:true},origin):send(res,409,{error:"Record changed. Refresh before deleting."},origin);
   }
   const {title,category,date,minutes,instructor,attendees}=body;
   if(!trainText(title,100)||!TRAIN_CATEGORIES.includes(category)||!date||!validScbaDate(date)||!Number.isInteger(minutes)||minutes<1||minutes>1440||!trainText(instructor,80)||!Array.isArray(attendees)||!attendees.length||attendees.length>MEMBER_NUMBERS.length||new Set(attendees).size!==attendees.length||!attendees.every(unit=>MEMBER_NUMBERS.includes(unit)))
    return send(res,400,{error:"Enter a valid training topic, date, duration, instructor and at least one attendee."},origin);
   const now=new Date().toISOString();
   const record={id,revision:randomUUID(),title:title.trim(),category,date,minutes,instructor:instructor.trim(),attendees:attendees.slice().sort(),createdAt:previous?.createdAt||now,createdBy:previous?.createdBy||member.unitNumber,updatedAt:now,updatedBy:member.unitNumber};
   const changed=Number(await redis.eval(INVENTORY_CAS,{keys:[TRAIN_RECORDS],arguments:[id,raw||"",JSON.stringify(record)]}));
   if(changed===-1)return send(res,409,{error:"Training record capacity reached. Contact administration."},origin);
   return changed===1?send(res,200,{record},origin):send(res,409,{error:"Record changed. Refresh before editing."},origin);
  }
  return send(res,400,{error:"Invalid training action."},origin);
 }catch{return send(res,503,{error:"Unable to access shared training storage. Try again shortly."},origin);}
}

// Configurable apparatus, bag and cabinet checklists. Only item counts and condition are persisted.
const CHECK_TEMPLATE_KEY="pvwc:equipment-checklists:templates:v1";
const CHECK_RESULT_KEY="pvwc:equipment-checklists:latest:v1";
const CHECK_TRUCKS=[["engine","Engine"],["tanker","Tanker"],["brush-1","Brush Truck 1"],["brush-2","Brush Truck 2"]].map(([id,name])=>({id,name,type:"truck",location:"",sections:[],revision:"",updatedAt:null}));
const CHECK_LOCATIONS=["Unassigned","Station",...CHECK_TRUCKS.map(t=>t.name)];
const CHECK_KINDS=["Compartment","Cabinet","Bag section","Other"];
const CHECK_CONDITIONS=["OK","Damaged","Needs attention","Missing"];
const checkId=id=>typeof id==="string"&&(CHECK_TRUCKS.some(t=>t.id===id)||inventoryUuid(id));
const checkName=(v,max=100)=>inventoryText(v,max)&&!!v.trim();
const CHECK_CAS=`
local current=redis.call('HGET',KEYS[1],ARGV[1])
if (current or '')~=ARGV[2] then return 0 end
if not current and redis.call('HLEN',KEYS[1])>=100 then return -1 end
redis.call('HSET',KEYS[1],ARGV[1],ARGV[3])
return 1
`;
const CHECK_SAVE_RESULT=`
local current=redis.call('HGET',KEYS[1],ARGV[1])
if (current or '')~=ARGV[2] then return 0 end
redis.call('HSET',KEYS[2],ARGV[1],ARGV[3])
return 1
`;
const CHECK_REMOVE=`
local current=redis.call('HGET',KEYS[1],ARGV[1])
if not current or current~=ARGV[2] then return 0 end
if redis.call('HEXISTS',KEYS[2],ARGV[1])==1 then return -1 end
return redis.call('HDEL',KEYS[1],ARGV[1])
`;
async function checkAssets(){
 const [rawTemplates,rawResults]=await Promise.all([redis.hGetAll(CHECK_TEMPLATE_KEY),redis.hGetAll(CHECK_RESULT_KEY)]);
 const stored=Object.values(rawTemplates).map(JSON.parse);
 const assets=[...CHECK_TRUCKS.map(t=>stored.find(r=>r.id===t.id)||t),...stored.filter(a=>a.type!=="truck").sort((a,b)=>a.name.localeCompare(b.name))];
 return assets.map(a=>({...a,latest:rawResults[a.id]?JSON.parse(rawResults[a.id]):null}));
}
function normalizeChecklistSections(sections){
 if(!Array.isArray(sections)||sections.length>40)return null;
 const ids=new Set();let total=0;const normalized=[];
 for(const section of sections){
  if(!section||!inventoryUuid(section.id)||ids.has(section.id)||!CHECK_KINDS.includes(section.kind)||!checkName(section.name,80)||!Array.isArray(section.items)||section.items.length>150)return null;
  ids.add(section.id);const items=[];
  for(const item of section.items){
   if(!item||!inventoryUuid(item.id)||ids.has(item.id)||!checkName(item.name,100)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>9999||++total>300)return null;
   ids.add(item.id);items.push({id:item.id,name:item.name.trim(),quantity:item.quantity});
  }
  normalized.push({id:section.id,name:section.name.trim(),kind:section.kind,items});
 }
 return normalized;
}
async function handleEquipmentChecklists(req,res,origin){
 if(origin&&origin!==ORIGIN)return send(res,403,{error:"Origin not allowed."},origin);
 if(!redis.isReady)return send(res,503,{error:"Checklist storage is starting. Try again shortly."},origin);
 try{
  const member=await memberSessionRecord((req.headers.authorization||"").replace(/^Bearer\s+/i,""));
  if(!member)return send(res,401,{error:"Member sign-in required."},origin);
  if(req.method==="GET")return send(res,200,{assets:await checkAssets()},origin);
  if(req.method!=="POST")return send(res,405,{error:"Method not allowed."},origin);
  let body;try{body=await readBody(req,160000);}catch{return send(res,400,{error:"Invalid checklist request."},origin);}
  if(!body||typeof body!=="object"||Array.isArray(body))return send(res,400,{error:"Invalid checklist request."},origin);
  if(body.action==="complete"){
   if(!checkId(body.id)||typeof body.revision!=="string"||!Array.isArray(body.rows))return send(res,400,{error:"Invalid checklist check."},origin);
   const raw=await redis.hGet(CHECK_TEMPLATE_KEY,body.id),asset=raw?JSON.parse(raw):CHECK_TRUCKS.find(t=>t.id===body.id);
   if(!asset||asset.revision!==body.revision)return send(res,409,{error:"This checklist changed. Refresh and start a new check."},origin);
   const expected=asset.sections.flatMap(s=>s.items.map(i=>({id:i.id,name:i.name,quantity:i.quantity,section:s.name,kind:s.kind})));
   if(!expected.length||expected.length!==body.rows.length)return send(res,400,{error:"Complete every item before saving."},origin);
   const rowMap=new Map();
   for(const row of body.rows){
    if(!row||!inventoryUuid(row.id)||rowMap.has(row.id)||!Number.isSafeInteger(row.actual)||row.actual<0||row.actual>9999||!CHECK_CONDITIONS.includes(row.condition)||(row.actual===0)!==(row.condition==="Missing"))return send(res,400,{error:"Enter a valid count and condition for every item."},origin);
    rowMap.set(row.id,row);
   }
   if(!expected.every(item=>rowMap.has(item.id)))return send(res,400,{error:"Complete every listed item."},origin);
   const rows=expected.map(i=>{const row=rowMap.get(i.id);return {...i,actual:row.actual,condition:row.condition,issue:row.actual!==i.quantity||row.condition!=="OK"};});
   const result={id:randomUUID(),assetId:asset.id,assetName:asset.name,revision:asset.revision,checkedAt:new Date().toISOString(),checkedBy:member.unitNumber,rows,issues:rows.filter(r=>r.issue).length};
   const saved=Number(await redis.eval(CHECK_SAVE_RESULT,{keys:[CHECK_TEMPLATE_KEY,CHECK_RESULT_KEY],arguments:[asset.id,raw||"",JSON.stringify(result)]}));
   return saved===1?send(res,200,{result},origin):send(res,409,{error:"This checklist changed. Refresh and restart the check."},origin);
  }
  if(!["verify","save-template","remove-template"].includes(body.action))return send(res,400,{error:"Invalid checklist action."},origin);
  const attemptKey="pvwc:checklists-admin-attempt:v1:"+member.unitNumber;
  const attempts=Number(await redis.eval(MEMBER_RATE,{keys:[attemptKey],arguments:[]}));
  if(attempts>10)return send(res,429,{error:"Too many attempts. Try again in 15 minutes."},origin);
  if(!pinMatches(body.pin))return send(res,403,{error:"Incorrect department admin passcode."},origin);
  await redis.del(attemptKey);
  if(body.action==="verify")return send(res,200,{success:true},origin);
  if(typeof body.id!=="string"||typeof body.revision!=="string"||(body.id&&!checkId(body.id)))return send(res,400,{error:"Invalid checklist template."},origin);
  const id=body.id||randomUUID(),fixed=CHECK_TRUCKS.find(t=>t.id===id),raw=await redis.hGet(CHECK_TEMPLATE_KEY,id),existing=raw?JSON.parse(raw):fixed;
  if((body.id&&!existing)||(existing&&existing.revision!==body.revision)||(!body.id&&body.revision!==""))return send(res,409,{error:"Checklist changed on another device. Refresh before editing."},origin);
  if(body.action==="remove-template"){
   if(fixed||!raw)return send(res,400,{error:"The default truck checklists cannot be removed."},origin);
   const removed=Number(await redis.eval(CHECK_REMOVE,{keys:[CHECK_TEMPLATE_KEY,CHECK_RESULT_KEY],arguments:[id,raw]}));
   if(removed===-1)return send(res,409,{error:"This checklist has a completed check. Rename it rather than deleting it."},origin);
   return removed===1?send(res,200,{success:true},origin):send(res,409,{error:"Checklist changed. Refresh before removing."},origin);
  }
  const sections=normalizeChecklistSections(body.sections),type=fixed?"truck":existing?.type||body.type;
  const name=fixed?fixed.name:body.name,location=fixed?"":body.location;
  if(!sections||!["truck","bag","cabinet"].includes(type)||(!fixed&&type==="truck")||!checkName(name,80)||(!fixed&&!CHECK_LOCATIONS.includes(location)))return send(res,400,{error:"Enter valid checklist names, compartments, items and quantities."},origin);
  const record={id,type,name:name.trim(),location,sections,revision:randomUUID(),updatedAt:new Date().toISOString(),updatedBy:member.unitNumber};
  const changed=Number(await redis.eval(CHECK_CAS,{keys:[CHECK_TEMPLATE_KEY],arguments:[id,raw||"",JSON.stringify(record)]}));
  if(changed===-1)return send(res,409,{error:"Checklist capacity reached. Contact department administration."},origin);
  if(changed!==1)return send(res,409,{error:"Checklist changed on another device. Refresh before editing."},origin);
  const latest=await redis.hGet(CHECK_RESULT_KEY,id);
  return send(res,200,{asset:{...record,latest:latest?JSON.parse(latest):null}},origin);
 }catch{return send(res,503,{error:"Unable to access shared checklists. Try again shortly."},origin);}
}

const app = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    });
    return res.end();
  }
  const url = new URL(req.url, "http://localhost");
  const memberBearer=()=>memberSessionRecord((req.headers.authorization||"").replace(/^Bearer\s+/i,""));
  if (url.pathname === "/api/training" || url.pathname.startsWith("/api/training/")) return handleTraining(req,res,origin,url);
  if (url.pathname === "/api/equipment-checklists") return handleEquipmentChecklists(req,res,origin);
  if (url.pathname === "/api/equipment-inventory") return handleEquipmentInventory(req,res,origin);
  if (url.pathname === "/api/scba") return handleScba(req,res,origin);
  if (url.pathname === "/health") return send(res, 200, { ok: true, storageReady: redis.isReady }, origin);
  if (url.pathname === "/api/operation-manuals" || url.pathname.startsWith("/api/operation-manuals/")) return handleOperationManuals(req,res,origin,url);
  if (url.pathname === "/api/report-drafts") return handleDraftVault(req,res,origin);
  const isCalendar = url.pathname === "/api/calendar";
  const isRepairs = url.pathname === "/api/repairs";
  const isPolicyVerify = url.pathname === "/api/policies/verify";
  const isPolicyContent = url.pathname === "/api/policies" || url.pathname === "/api/policies/pdf";
  const isUniformOrders = url.pathname === "/api/uniform-orders";
  const isActivity = url.pathname === "/api/activity";
  const isActiveCalls = url.pathname === "/api/active-calls";
  if (url.pathname !== "/api/status" && !isCalendar && !isRepairs && !isPolicyVerify && !isPolicyContent && !isUniformOrders && !isActivity && !isActiveCalls) return send(res, 404, { error: "Not found" }, origin);
  if (origin && origin !== ORIGIN) return send(res, 403, { error: "Origin not allowed" }, origin);
  if (isPolicyVerify) {
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" }, origin);
    if (!sopManual || !POLICY_PIN) return send(res, 503, { error: "Policy access is not configured." }, origin);
    try {
      const body = await readBody(req);
      const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
      if (!policyPinMatches(body.pin)) {
        if (!rateAllowed("policy:" + ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
        return send(res, 401, { error: "Incorrect password." }, origin);
      }
      const token = randomUUID();
      policySessions.set(token, Date.now() + 8 * 60 * 60 * 1000);
      return send(res, 200, { success: true, token }, origin);
    } catch { return send(res, 400, { error: "Invalid request." }, origin); }
  }
  if (isPolicyContent) {
    if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" }, origin);
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const expires = policySessions.get(token);
    if (!token || !expires || expires < Date.now()) {
      policySessions.delete(token);
      return send(res, 401, { error: "Policy access has expired. Unlock the section again." }, origin);
    }
    if(!sopManual)return send(res,503,{error:"SOP manual unavailable."},origin);
    if(url.pathname.endsWith("/pdf")){
      res.writeHead(200,{"Content-Type":"application/pdf","Content-Length":sopManual.pdf.length,"Content-Disposition":'inline; filename="PVWC_SOP_Manual_Draft_5.pdf"',"Cache-Control":"private, no-store","Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin","X-Content-Type-Options":"nosniff"});
      return res.end(sopManual.pdf);
    }
    return send(res, 200, { html: sopManual.html, version:"0.5", pages:34 }, origin);
  }
  try {
    if (req.method === "GET" && isUniformOrders) return send(res, 405, { error: "Method not allowed" }, origin);
    if (req.method === "GET") {
      if (!redis.isReady) return send(res, 503, { error: "Shared department storage is starting. Try again shortly." }, origin);
      if(!await memberBearer())return send(res,401,{error:"Member sign-in required."},origin);
      if (isRepairs) {
        const savedRequests = await redis.get(REPAIRS_KEY);
        let requests = [];
        if (savedRequests) { try { const parsed = JSON.parse(savedRequests); if (Array.isArray(parsed)) requests = parsed; } catch {} }
        return send(res, 200, { requests }, origin);
      }
      if (isCalendar) {
        const savedEvents = await redis.get(CALENDAR_KEY);
        let events = [];
        if (savedEvents) { try { const parsed = JSON.parse(savedEvents); if (Array.isArray(parsed)) events = parsed; } catch {} }
        return send(res, 200, { events }, origin);
      }
      const saved = await redis.get(KEY);
      let state = defaultState();
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit];
        } catch {}
      }
      return send(res, 200, { units: state }, origin);
    }
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" }, origin);
    if (!redis.isReady) return send(res, 503, { error: "Shared status storage is starting. Try again shortly." }, origin);
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
    const body = await readBody(req);
    if (isActivity) {
      if(body.action!=="list")return await handleMemberAccess(body,ip,res,origin);
      if (body.action === "list") {
        if (!pinMatches(body.pin)) {
          if (!rateAllowed("activity:" + ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
          return send(res, 401, { error: "Incorrect department passcode." }, origin);
        }
        let entries = [];
        const savedActivity = await redis.get(ACTIVITY_KEY);
        if (savedActivity) { try { const parsed = JSON.parse(savedActivity); if (Array.isArray(parsed)) entries = parsed; } catch {} }
        return send(res, 200, { entries }, origin);
      }
      return send(res, 400, { error: "Invalid activity action." }, origin);
    }
    if (isActiveCalls) {
      const savedCalls = await redis.get(ACTIVE_CALLS_KEY);
      let calls = [];
      if (savedCalls) { try { const parsed = JSON.parse(savedCalls); if (Array.isArray(parsed)) calls = parsed; } catch {} }
      if (body.action === "list") {if(!await memberBearer())return send(res,401,{error:"Member sign-in required."},origin);return send(res, 200, { calls }, origin);}
      if (!pinMatches(body.pin)) {
        if (!rateAllowed("active-calls:" + ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
        return send(res, 401, { error: "Incorrect department passcode." }, origin);
      }
      if (body.action === "verify") return send(res, 200, { success: true }, origin);
      const CALL_TYPES = ["MVA", "Medical Call", "Brush Fire", "Structure Fire", "Grass / Field Fire", "Vehicle Fire", "Alarm", "Rescue / Entrapment", "Hazmat", "Public Assist", "Other"];
      if (body.action === "create") {
        if (!rateAllowed("active-call-create:" + ip)) return send(res, 429, { error: "Too many updates. Please try again later." }, origin);
        if (typeof body.type !== "string" || !CALL_TYPES.includes(body.type) ||
            typeof body.units !== "string" || !body.units.trim() || body.units.trim().length > 240 ||
            typeof (body.notes ?? "") !== "string" || (body.notes ?? "").length > 500)
          return send(res, 400, { error: "Choose a valid call type and enter responding units. Notes must be 500 characters or fewer." }, origin);
        if (calls.length >= 50) return send(res, 400, { error: "The active call list is full. Remove completed calls first." }, origin);
        const call = { id: randomUUID(), type: body.type, units: body.units.trim(), notes: (body.notes || "").trim(), createdAt: new Date().toISOString() };
        calls.unshift(call);
        await redis.set(ACTIVE_CALLS_KEY, JSON.stringify(calls));
        return send(res, 201, { success: true, calls }, origin);
      }
      if (body.action === "edit") {
        if (typeof body.id !== "string" || !CALL_TYPES.includes(body.type) ||
            !Array.isArray(body.units) || body.units.length < 1 || body.units.length > UNITS.length ||
            body.units.some(unit => !UNITS.includes(unit)) || new Set(body.units).size !== body.units.length ||
            typeof (body.notes ?? "") !== "string" || (body.notes ?? "").length > 500)
          return send(res, 400, { error: "Choose a valid call type, at least one responding unit, and notes no longer than 500 characters." }, origin);
        if (!rateAllowed("active-call-edit:" + ip)) return send(res, 429, { error: "Too many updates. Please try again later." }, origin);
        const index = calls.findIndex(call => call.id === body.id);
        if (index < 0) return send(res, 404, { error: "Active call not found." }, origin);
        const call = calls[index], oldUnits = Array.isArray(call.dispatchedUnits) ? call.dispatchedUnits : [];
        const previousStatuses = { ...(call.previousStatuses || {}) };
        let state = defaultState();
        const savedStatus = await redis.get(KEY);
        if (savedStatus) { try { const parsed = JSON.parse(savedStatus); for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit]; } catch {} }
        const now = new Date().toISOString();
        if (oldUnits.length) {
          for (const unit of oldUnits.filter(unit => !body.units.includes(unit))) {
            const original = previousStatuses[unit];
            const otherCalls = calls.filter(other => other.id !== call.id && Array.isArray(other.dispatchedUnits) && other.dispatchedUnits.includes(unit));
            if (otherCalls.length) {
              for (const other of otherCalls) { if (!other.previousStatuses) other.previousStatuses = {}; if (STATUSES.includes(original)) other.previousStatuses[unit] = original; }
            } else if (STATUSES.includes(original) && state[unit]?.status === "On a Call") state[unit] = { status: original, updatedAt: now };
            delete previousStatuses[unit];
          }
          for (const unit of body.units.filter(unit => !oldUnits.includes(unit))) {
            const other = calls.find(item => item.id !== call.id && Array.isArray(item.dispatchedUnits) && item.dispatchedUnits.includes(unit) && STATUSES.includes(item.previousStatuses?.[unit]));
            previousStatuses[unit] = other ? other.previousStatuses[unit] : (state[unit]?.status || "Available");
            state[unit] = { status: "On a Call", updatedAt: now };
          }
          for (const unit of body.units) if (oldUnits.includes(unit) && state[unit]?.status !== "On a Call") state[unit] = { status: "On a Call", updatedAt: now };
          call.dispatchedUnits = [...body.units];
          call.previousStatuses = previousStatuses;
        }
        call.type = body.type; call.units = body.units.join(", "); call.notes = (body.notes || "").trim(); call.updatedAt = now;
        await Promise.all([redis.set(KEY, JSON.stringify(state)), redis.set(ACTIVE_CALLS_KEY, JSON.stringify(calls))]);
        return send(res, 200, { success: true, calls, units: state }, origin);
      }
      if (body.action === "delete") {
        if (typeof body.id !== "string") return send(res, 404, { error: "Active call not found." }, origin);
        const removedCall = calls.find(call => call.id === body.id);
        if (!removedCall) return send(res, 404, { error: "Active call not found." }, origin);
        calls = calls.filter(call => call.id !== body.id);
        let state = defaultState();
        const savedStatus = await redis.get(KEY);
        if (savedStatus) { try { const parsed = JSON.parse(savedStatus); for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit]; } catch {} }
        const previousStatuses = removedCall.previousStatuses && typeof removedCall.previousStatuses === "object" ? removedCall.previousStatuses : {};
        const removedUnits = Array.isArray(removedCall.dispatchedUnits) ? removedCall.dispatchedUnits : [];
        const now = new Date().toISOString();
        for (const unit of removedUnits) {
          if (!UNITS.includes(unit) || !previousStatuses[unit] || !STATUSES.includes(previousStatuses[unit])) continue;
          const stillOnAnotherCall = calls.some(call => Array.isArray(call.dispatchedUnits) && call.dispatchedUnits.includes(unit));
          if (stillOnAnotherCall) {
            // Carry the original pre-dispatch status forward until the last overlapping call is cleared.
            for (const call of calls) if (Array.isArray(call.dispatchedUnits) && call.dispatchedUnits.includes(unit)) {
              if (!call.previousStatuses || typeof call.previousStatuses !== "object") call.previousStatuses = {};
              call.previousStatuses[unit] = previousStatuses[unit];
            }
          } else if (state[unit]?.status === "On a Call") {
            state[unit] = { status: previousStatuses[unit], updatedAt: now };
          }
        }
        await Promise.all([redis.set(KEY, JSON.stringify(state)), redis.set(ACTIVE_CALLS_KEY, JSON.stringify(calls))]);
        return send(res, 200, { success: true, calls, units: state }, origin);
      }
      return send(res, 400, { error: "Invalid active call action." }, origin);
    }
    if (isUniformOrders) {
      const UNIFORM_ORDER_KEY = "pvwc:uniform-orders";
      let orders = [];
      const savedOrders = await redis.get(UNIFORM_ORDER_KEY);
      if (savedOrders) { try { const parsed = JSON.parse(savedOrders); if (Array.isArray(parsed)) orders = parsed; } catch {} }
      if (body.action === "list") {
        if (!pinMatches(body.pin)) {
          if (!rateAllowed("uniform-orders:" + ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
          return send(res, 401, { error: "Incorrect department password." }, origin);
        }
        return send(res, 200, { orders }, origin);
      }
      if (body.action === "delete") {
        if (!pinMatches(body.pin)) {
          if (!rateAllowed("uniform-orders:" + ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
          return send(res, 401, { error: "Incorrect department password." }, origin);
        }
        if (typeof body.id !== "string" || !orders.some(order => order.id === body.id)) return send(res, 404, { error: "Uniform request not found." }, origin);
        orders = orders.filter(order => order.id !== body.id);
        await redis.set(UNIFORM_ORDER_KEY, JSON.stringify(orders));
        return send(res, 200, { success: true, orders }, origin);
      }
      if (body.action !== "create") return send(res, 400, { error: "Invalid uniform order action." }, origin);
      if(!await memberBearer())return send(res,401,{error:"Member sign-in required."},origin);
      if (!rateAllowed("uniform-submit:" + ip)) return send(res, 429, { error: "Too many submissions. Please try again later." }, origin);
      const { member, unitNumber, items } = body;
      const allowedItems = ["Uniform Snapback Hat", "Uniform Fitted Hat", "Uniform T-Shirt", "Long Sleeve Shirt", "Uniform Pants", "Uniform Hoodie", "Uniform Jacket"];
      if (typeof member !== "string" || !member.trim() || member.trim().length > 80 ||
          typeof unitNumber !== "string" || !unitNumber.trim() || unitNumber.trim().length > 40 ||
          !Array.isArray(items) || items.length < 1 || items.length > allowedItems.length ||
          items.some(item => !item || !allowedItems.includes(item.name) || typeof item.size !== "string" || !item.size.trim() || item.size.trim().length > 30 || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) ||
          new Set(items.map(item => item.name)).size !== items.length)
        return send(res, 400, { error: "Please enter your name, unit number, and a size and quantity for each selected item." }, origin);
      if (orders.length >= 500) return send(res, 400, { error: "The uniform order list has reached its limit. Contact department leadership." }, origin);
      const order = { id: randomUUID(), member: member.trim(), unitNumber: unitNumber.trim(), items: items.map(item => ({ name: item.name, size: item.size.trim(), quantity: item.quantity })), createdAt: new Date().toISOString() };
      orders.unshift(order);
      await redis.set(UNIFORM_ORDER_KEY, JSON.stringify(orders));
      return send(res, 201, { success: true, orderId: order.id }, origin);
    }
    if (!pinMatches(body.pin)) {
      if (!rateAllowed(ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
      return send(res, 401, { error: "Incorrect department passcode." }, origin);
    }
    if (body.action === "verify") return send(res, 200, { success: true }, origin);
    if (body.action === "dispatch") {
      const CALL_TYPES = ["MVA", "Medical Call", "Brush Fire", "Structure Fire", "Grass / Field Fire", "Vehicle Fire", "Alarm", "Rescue / Entrapment", "Hazmat", "Public Assist", "Other"];
      if (!CALL_TYPES.includes(body.type) || !Array.isArray(body.units) || body.units.length < 1 || body.units.length > UNITS.length ||
          body.units.some(unit => !UNITS.includes(unit)) || new Set(body.units).size !== body.units.length ||
          typeof (body.notes ?? "") !== "string" || (body.notes ?? "").length > 500)
        return send(res, 400, { error: "Choose a valid call type, at least one valid responding unit, and notes no longer than 500 characters." }, origin);
      if (!rateAllowed("dispatch:" + ip)) return send(res, 429, { error: "Too many dispatch updates. Please try again later." }, origin);
      const [savedStatus, savedCalls] = await Promise.all([redis.get(KEY), redis.get(ACTIVE_CALLS_KEY)]);
      let state = defaultState(), calls = [];
      if (savedStatus) { try { const parsed = JSON.parse(savedStatus); for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit]; } catch {} }
      if (savedCalls) { try { const parsed = JSON.parse(savedCalls); if (Array.isArray(parsed)) calls = parsed; } catch {} }
      if (calls.length >= 50) return send(res, 400, { error: "The active call list is full. Remove completed calls first." }, origin);
      const now = new Date().toISOString();
      const previousStatuses = {};
      body.units.forEach(unit => {
        const existingCall = calls.find(call => Array.isArray(call.dispatchedUnits) && call.dispatchedUnits.includes(unit) && call.previousStatuses && STATUSES.includes(call.previousStatuses[unit]));
        previousStatuses[unit] = existingCall ? existingCall.previousStatuses[unit] : (state[unit]?.status || "Available");
        state[unit] = { status: "On a Call", updatedAt: now };
      });
      const call = { id: randomUUID(), type: body.type, units: body.units.join(", "), dispatchedUnits: [...body.units], previousStatuses, notes: (body.notes || "").trim(), createdAt: now };
      calls.unshift(call);
      await Promise.all([redis.set(KEY, JSON.stringify(state)), redis.set(ACTIVE_CALLS_KEY, JSON.stringify(calls))]);
      return send(res, 201, { success: true, units: state, calls, call }, origin);
    }
    if (isRepairs) {
      let savedRequests = await redis.get(REPAIRS_KEY);
      let requests = [];
      if (savedRequests) { try { const parsed = JSON.parse(savedRequests); if (Array.isArray(parsed)) requests = parsed; } catch {} }
      if (body.action === "create") {
        const { member, asset, item = "", priority, reportedDate, issue, parts = "", unavailable = false } = body;
        if (typeof member !== "string" || !member.trim() || member.length > 80 ||
            typeof asset !== "string" || !asset.trim() || asset.length > 100 ||
            typeof item !== "string" || item.length > 120 ||
            !REPAIR_PRIORITIES.includes(priority) || typeof reportedDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(reportedDate) ||
            typeof issue !== "string" || !issue.trim() || issue.length > 1200 ||
            typeof parts !== "string" || parts.length > 700 || typeof unavailable !== "boolean")
          return send(res, 400, { error: "Please complete all required repair request fields." }, origin);
        if (requests.length >= 500) return send(res, 400, { error: "The repair request list has reached its limit." }, origin);
        requests.push({ id: randomUUID(), member: member.trim(), asset: asset.trim(), item: item.trim(), priority, reportedDate, issue: issue.trim(), parts: parts.trim(), unavailable, status: "Submitted", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      } else if (body.action === "delete") {
        const found = requests.find(request => request.id === body.id);
        if (!found || found.status !== "Completed") return send(res, 400, { error: "Only completed repair requests can be deleted." }, origin);
        requests = requests.filter(request => request.id !== body.id);
      } else if (body.action === "status") {
        if (typeof body.id !== "string" || !REPAIR_STATUSES.includes(body.status)) return send(res, 400, { error: "Invalid repair request update." }, origin);
        const found = requests.find(request => request.id === body.id);
        if (!found) return send(res, 404, { error: "Repair request not found." }, origin);
        found.status = body.status; found.updatedAt = new Date().toISOString();
      } else return send(res, 400, { error: "Invalid repair request action." }, origin);
      requests.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
      await redis.set(REPAIRS_KEY, JSON.stringify(requests));
      return send(res, 200, { success: true, requests }, origin);
    }
    if (isCalendar) {
      let savedEvents = await redis.get(CALENDAR_KEY);
      let events = [];
      if (savedEvents) { try { const parsed = JSON.parse(savedEvents); if (Array.isArray(parsed)) events = parsed; } catch {} }
      if (body.action === "delete") {
        if (typeof body.id !== "string" || !events.some(event => event.id === body.id)) return send(res, 404, { error: "Calendar event not found." }, origin);
        events = events.filter(event => event.id !== body.id);
      } else if (body.action === "create" || body.action === "update") {
        const { title, type, date, startTime = "", endTime = "", location = "", details = "" } = body;
        if (typeof title !== "string" || !title.trim() || title.trim().length > 100 ||
            !EVENT_TYPES.includes(type) || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            (startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) ||
            (endTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) ||
            typeof location !== "string" || location.length > 120 ||
            typeof details !== "string" || details.length > 500) return send(res, 400, { error: "Please check the event details and try again." }, origin);
        const now = new Date().toISOString();
        if (body.action === "create") {
          if (events.length >= 300) return send(res, 400, { error: "The calendar has reached its event limit." }, origin);
          events.push({ id: randomUUID(), title: title.trim(), type, date, startTime, endTime, location: location.trim(), details: details.trim(), createdAt: now, updatedAt: now });
        } else {
          const index = events.findIndex(event => event.id === body.id);
          if (index < 0) return send(res, 404, { error: "Calendar event not found." }, origin);
          events[index] = { ...events[index], title: title.trim(), type, date, startTime, endTime, location: location.trim(), details: details.trim(), updatedAt: now };
        }
      } else return send(res, 400, { error: "Invalid calendar action." }, origin);
      events.sort((a, b) => (a.date + (a.startTime || "23:59")).localeCompare(b.date + (b.startTime || "23:59")));
      await redis.set(CALENDAR_KEY, JSON.stringify(events));
      return send(res, 200, { success: true, events }, origin);
    }
    if (!UNITS.includes(body.unit) || !STATUSES.includes(body.status)) return send(res, 400, { error: "Invalid unit or status." }, origin);
    const saved = await redis.get(KEY);
    let state = defaultState();
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit];
      } catch {}
    }
    state[body.unit] = { status: body.status, updatedAt: new Date().toISOString() };
    await redis.set(KEY, JSON.stringify(state));
    return send(res, 200, { success: true, units: state }, origin);
  } catch (err) {
    console.error("Status API error:", err.message);
    return send(res, 500, { error: "Unable to load or update unit status." }, origin);
  }
});
app.listen(PORT, "0.0.0.0", () => console.log(`PVWC unit status API listening on ${PORT}`));
