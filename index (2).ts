import {serve} from "https://deno.land/std@0.224.0/http/server.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
async function hmac(secret:string,data:string){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(data));return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("");}
serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  const b=await req.json();if(!b.registration_id||!b.razorpay_order_id||!b.razorpay_payment_id||!b.razorpay_signature)throw new Error("Missing payment verification fields.");
  const secret=Deno.env.get("RAZORPAY_KEY_SECRET")!;
  const expected=await hmac(secret,`${b.razorpay_order_id}|${b.razorpay_payment_id}`);
  if(expected!==b.razorpay_signature)throw new Error("Payment signature verification failed.");
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const {data:reg,error}=await admin.from("registrations").select("id,razorpay_order_id,payment_status").eq("id",b.registration_id).single();
  if(error||!reg||reg.razorpay_order_id!==b.razorpay_order_id)throw new Error("Registration/order mismatch.");
  if(reg.payment_status!=="paid"){
    const {error:updateError}=await admin.from("registrations").update({payment_status:"paid",razorpay_payment_id:b.razorpay_payment_id}).eq("id",b.registration_id);
    if(updateError)throw updateError;
  }
  return reply({verified:true});
 }catch(e){return reply({verified:false,error:e.message||"Verification failed."},400);}
});