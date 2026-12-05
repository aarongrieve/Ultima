import { createClient } from '@supabase/supabase-js'
// Run against a LOCAL Supabase only (npx supabase start). It creates test users and data.
const URL=process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321', ANON=process.env.ANON, SRV=process.env.SRV
if (!URL.includes('127.0.0.1') && !URL.includes('localhost')) throw new Error('Refusing to run against a non-local database')
const admin=createClient(URL,SRV,{auth:{persistSession:false}})
const ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m)
async function user(email, patch){
  const {data,error}=await admin.auth.admin.createUser({email,password:'Passw0rd!x',email_confirm:true}); if(error) throw error
  if(patch) { const r=await admin.from('profiles').update(patch).eq('id',data.user.id); if(r.error) throw r.error }
  const c=createClient(URL,ANON,{auth:{persistSession:false}}); await c.auth.signInWithPassword({email,password:'Passw0rd!x'}); return [c,data.user.id]
}
const [staff]=await user('staff@t.io',{account_role:'admin',ultima_admin:true})
const [disp]=await user('disp@t.io',{account_role:'dispatcher'})
const [anon]=[createClient(URL,ANON)]
// staff creates companies
const ins=await staff.from('operator_companies').insert([
 {company_name:'Oxford Co',dispatch_postcode:'OX4 2AB',dispatch_latitude:51.745,dispatch_longitude:-1.225,travel_radius_miles:25,availability:'available_for_callouts',rank:'preferred',ranking_notes:'secret'},
 {company_name:'Cardiff Co',dispatch_latitude:51.48,dispatch_longitude:-3.18},
 {company_name:'Reading Co',dispatch_latitude:51.454,dispatch_longitude:-0.97,availability:'unavailable'},
],{defaultToNull:false}).select('id,company_name'); ok(!ins.error && ins.data.length===3,'staff inserts companies '+(ins.error?.message??''))
const ox=ins.data[0].id
const jt=(await staff.from('dispatch_job_types').select('id').limit(1).single()).data.id
ok(!(await staff.from('operator_approvals').insert({company_id:ox,job_type_id:jt,valid_until:'2030-01-01'})).error,'staff adds approval')
const f=(await staff.from('operator_filters').insert({name:'RTA clean-up'}).select('id').single()).data.id
ok(!(await staff.from('company_filters').insert({company_id:ox,filter_id:f})).error,'staff links filter')
// dispatcher
const d1=await disp.from('operator_companies').select('*'); ok(d1.data?.length===0,'dispatcher cannot read companies table directly')
const s=await disp.rpc('search_operators',{p_lat:51.75,p_lng:-1.257,p_radius_miles:50,p_job_type_id:jt})
ok(!s.error && s.data.length===2 && s.data[0].company_name==='Oxford Co' && s.data[0].approved_for_job,'dispatcher search within 50mi returns Oxford first, approved '+JSON.stringify(s.error??s.data.map(r=>[r.company_name,r.distance_miles])))
ok(s.data?.[0]?.rank===null && s.data?.[0]?.ranking_notes===null,'dispatcher does not see rank/notes')
const s2=await disp.rpc('search_operators',{p_lat:51.75,p_lng:-1.257,p_radius_miles:50,p_filter_ids:[f]}); ok(s2.data?.length===1,'filter narrows results')
const s3=await staff.rpc('search_operators',{p_lat:51.75,p_lng:-1.257,p_radius_miles:50}); ok(s3.data?.[0]?.rank==='preferred','staff sees rank')
const ds=await disp.from('dispatch_searches').insert({postcode:'OX1 1BP'}).select('id').single(); ok(!ds.error,'dispatcher logs search')
ok(!(await disp.from('dispatch_search_outcomes').insert({search_id:ds.data.id,company_id:ox,outcome:'no_answer'})).error,'dispatcher records outcome')
const ch=await disp.rpc('operator_checks',{p_company:ox}); ok(!ch.error && ch.data.approvals.length===1,'dispatcher sees operator checks')
ok(!(await disp.from('callouts').insert({job_postcode:'OX1'})).error,'dispatcher creates callout')
const dm=await disp.rpc('admin_metrics'); ok(!!dm.error,'dispatcher blocked from admin metrics')
// operator via invitation flow
await admin.from('operator_memberships').insert({company_id:ox,invitation_email:'op@t.io',invitation_sent_at:new Date().toISOString(),company_admin:true})
const [op,opId]=await user('op@t.io')
const prof=(await admin.from('profiles').select('*').eq('id',opId).single()).data
ok(prof.current_membership_id && prof.account_role==='operator','new user auto-linked to invitation')
const mc=await op.rpc('my_company'); ok(mc.data?.company_name==='Oxford Co' && mc.data.rank===undefined,'operator sees own company without rank')
ok(!(await op.rpc('update_my_company',{p:{duty_phone:'0123',availability:'unavailable'}})).error,'company admin updates details')
const after=(await admin.from('operator_companies').select('duty_phone,availability,profile_last_confirmed_at,rank').eq('id',ox).single()).data
ok(after.duty_phone==='0123'&&after.availability==='unavailable'&&after.profile_last_confirmed_at&&after.rank==='preferred','update applied, rank untouched')
const od=await op.from('operator_companies').select('*'); ok(od.data?.length===0,'operator cannot read companies table')
const os=await op.rpc('search_operators',{p_lat:51.75,p_lng:-1.257}); ok(!!os.error,'operator blocked from dispatch search')
const path=`${ox}/test.txt`
const up=await op.storage.from('evidence').upload(path,new Blob(['hi'])); ok(!up.error,'operator uploads own file '+(up.error?.message??''))
const bad=await op.storage.from('evidence').upload(`${ins.data[1].id}/x.txt`,new Blob(['x'])); ok(!!bad.error,'operator blocked uploading to another company')
const ev=await op.from('evidence_submissions').insert({company_id:ox,document_title:'Insurance',file_path:path,review_status:'in_review'}).select('id').single(); ok(!ev.error,'operator submits evidence')
const self=await op.from('evidence_submissions').update({review_status:'approved'}).eq('id',ev.data.id).select(); ok(self.data?.length===0,'operator cannot approve own evidence')
const evOther=await op.from('evidence_submissions').insert({company_id:ins.data[1].id,document_title:'x'}); ok(!!evOther.error,'operator blocked adding evidence to another company')
ok((await staff.from('evidence_submissions').update({review_status:'approved'}).eq('id',ev.data.id).select()).data.length===1,'staff approves evidence')
const signed=await staff.storage.from('evidence').createSignedUrl(path,60); ok(!signed.error,'staff opens file')
const cl=await op.from('callouts').select('*'); ok(cl.data?.length===0,'operator cannot see callouts')
// anonymous
const a1=await anon.from('operator_companies').select('*'); const a2=await anon.from('operator_filters').select('*'); const a3=await anon.from('profiles').select('*')
ok((a1.data??[]).length===0&&(a2.data??[]).length===0&&(a3.data??[]).length===0,'anonymous sees nothing')
// revoked dispatcher
await admin.from('profiles').update({dispatcher_access_revoked:true}).eq('email','disp@t.io')
ok(!!(await disp.rpc('search_operators',{p_lat:51.75,p_lng:-1.257})).error,'revoked dispatcher blocked')
const m=await staff.rpc('admin_metrics'); ok(!m.error && m.data.operators_active===3,'staff metrics '+JSON.stringify(m.data))
