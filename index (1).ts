import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
serve(async req=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  try{
    const body=await req.json();
    const full_name=String(body.full_name||"").trim(),email=String(body.email||"").trim(),mobile=String(body.mobile||"").trim(),dob=String(body.dob||""),place=String(body.place||"").trim();
    const fide_id=String(body.fide_id||"").trim(),fide_rating=body.fide_rating?Number(body.fide_rating):null;
    if(!full_name||!email||!mobile||!dob||!place)throw new Error("Please complete all required fields.");
    if(fide_rating!==null&&(!Number.isInteger(fide_rating)||fide_rating<0||fide_rating>3000))throw new Error("Invalid FIDE rating.");
    const key_id=Deno.env.get("RAZORPAY_KEY_ID")!,key_secret=Deno.env.get("RAZORPAY_KEY_SECRET")!;
    const auth=btoa(`${key_id}:${key_secret}`);
    const orderRes=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",headers:{"Authorization":`Basic ${auth}`,"Content-Type":"application/json"},body:JSON.stringify({amount:50000,currency:"INR",receipt:`SCA-${crypto.randomUUID().slice(0,20)}`,notes:{tournament:"1st SCA Open Chess Tournament 2027",player:full_name}})});
    const order=await orderRes.json();if(!orderRes.ok)throw new Error(order.error?.description||"Razorpay order creation failed.");
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const {data:registration_id,error}=await admin.rpc("reserve_registration",{p_full_name:full_name,p_email:email,p_mobile:mobile,p_dob:dob,p_place:place,p_fide_id:fide_id,p_fide_rating:fide_rating,p_order_id:order.id});
    if(error){await fetch(`https://api.razorpay.com/v1/orders/${order.id}`,{method:"PATCH",headers:{"Authorization":`Basic ${auth}`,"Content-Type":"application/json"},body:JSON.stringify({notes:{cancelled:"capacity-or-validation"}})});throw new Error(error.message.includes("REGISTRATION_FULL")?"All 50 seats are currently reserved or filled.":"Could not reserve a registration slot.");}
    return reply({order_id:order.id,amount:order.amount,registration_id,key_id});
  }catch(e){return reply({error:e.message||"Unable to create order."},400);}
});