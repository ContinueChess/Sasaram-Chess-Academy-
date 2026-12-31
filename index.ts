import {serve} from "https://deno.land/std@0.224.0/http/server.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
async function hmac(secret:string,data:string){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(data));return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("");}
serve(async req=>{
 const raw=await req.text(),sig=req.headers.get("x-razorpay-signature")||"",secret=Deno.env.get("RAZORPAY_WEBHOOK_SECRET")!;
 if(await hmac(secret,raw)!==sig)return new Response("Invalid signature",{status:401});
 const event=JSON.parse(raw);
 if(event.event==="payment.captured"){
  const payment=event.payload.payment.entity,orderId=payment.order_id;
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  await admin.from("registrations").update({payment_status:"paid",razorpay_payment_id:payment.id}).eq("razorpay_order_id",orderId);
 }
 return new Response("ok");
});