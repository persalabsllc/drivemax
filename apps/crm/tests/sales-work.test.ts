import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import {
  readWorkspaceRecords,
  workspaceTables,
} from "../lib/workspace-records";
import { demoWorkspace } from "../lib/demo";
import {
  workToday,
  matchInventory,
  emptyPreferences,
  emptyProgress,
  emptyPrep,
} from "../lib/sales-work";
import { verifyWorkflows } from "../scripts/verify-workflows.mjs";
import { salesFunnel } from "../lib/sales-reports";
import { dayKey } from "../lib/model";
import { starterEmailTemplates } from "../lib/email";
const org = "d5a1c100-0000-4000-8000-000000000001",
  owner = "00000000-0000-4000-8000-000000000099",
  sales = "00000000-0000-4000-8000-000000000098",
  other = "00000000-0000-4000-8000-000000000097";
test("sales workflows: real SQL scheduling, deduplication, appointment changes, stopping rules and tenant permissions", async (t) => {
  const pg = new PGlite();
  const one = async (sql: string, args: unknown[] = []) =>
    (await pg.query<any>(sql, args)).rows[0];
  const command = async (p: unknown, actor = owner, organization = org) =>
    (
      await one("select dmcrm_command($1,$2,$3::jsonb) id", [
        organization,
        actor,
        JSON.stringify(p),
      ])
    ).id;
  const prepare = () => one("select dmcrm_workflow_prepare() n");
  try {
    await pg.exec(
      "create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);",
    );
    for (const f of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await pg.exec(
        await fs.readFile(
          new URL("../../../supabase/migrations/" + f, import.meta.url),
          "utf8",
        ),
      );
    await pg.exec(
      `insert into auth.users(id,email) values('${owner}','owner@example.invalid'),('${sales}','sales@example.invalid');insert into staff(id,email,name,role) values('${owner}','owner@example.invalid','Test Owner','owner');`,
    );
    for (const f of (await fs.readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort()) {
      if (f === "018_profile_names.sql") {
        await pg.query(
          "update dmcrm_staff set name='Kyle',first_name='Kyle',last_name='' where org_id=$1 and user_id=$2",
          [org, owner],
        );
        await pg.query(
          "update dmcrm_members set name='Kyle' where org_id=$1 and user_id=$2",
          [org, owner],
        );
      }
      await pg.exec(
        await fs.readFile(new URL("../db/" + f, import.meta.url), "utf8"),
      );
    }
    const staff = (
      await one("select id from dmcrm_staff where org_id=$1 and user_id=$2", [
        org,
        owner,
      ])
    ).id;
    await pg.exec(
      `insert into dmcrm_members(org_id,user_id,name,role) values('${org}','${sales}','Sales User','sales');insert into dmcrm_staff(org_id,user_id,name,email,role) values('${org}','${sales}','Sales User','sales@example.invalid','sales');insert into dmcrm_orgs(id,name,slug) values('${other}','Other dealership','workflow-other');update dmcrm_workflow_rules set business_hours=false;`,
    );
    const make = async () => {
      const c = await one(
        "insert into dmcrm_customers(org_id,name,email,source,assigned_to) values($1,'Jamie Example',$2,'Website',$3) returning *",
        [org, `${crypto.randomUUID()}@example.invalid`, staff],
      );
      const o = await one(
        "insert into dmcrm_opportunities(org_id,customer_id,assigned_to,vehicle_interest) values($1,$2,$3,'Ford Fusion') returning *",
        [org, c.id, staff],
      );
      return { c, o };
    };
    await t.test("repeat test-drive forms reuse the exact active stock; staff can separate one request", async () => {
      const vin="1HGCM82633A004352";
      await pg.query("insert into public.dmcrm_inventory(org_id,vin,stock_number,year,make,model,mileage,cost,price,acquired_on) values($1,$2,'LEADTEST',2003,'Honda','Accord',110000,2100,3600,current_date)",[org,vin]);
      const submit=async()=>{
        const id=crypto.randomUUID();
        const payload={name:"Repeat Shopper",phone:"2025550160",email:"repeat@example.invalid",kind:"vehicle",preferred_contact:"Email",details:{originalVehicleVin:vin,originalVehicleTitle:"2003 Honda Accord",purpose:"test-drive",preferredVisit:"Tuesday after 3 PM"}};
        await pg.query("insert into dmcrm_website_intake(id,org_id,message_id,payload,received_at) values($1,$2,$3,$4,now())",[id,org,crypto.randomUUID(),JSON.stringify(payload)]);
        assert.ok((await one("select dmcrm_import_website_inquiry($1) ok",[id])).ok);
        return one("select * from dmcrm_website_intake where id=$1",[id]);
      };
      const first=await submit(),second=await submit();
      assert.equal(first.customer_id,second.customer_id);assert.equal(first.opportunity_id,second.opportunity_id);
      assert.equal((await one("select count(*)::int n from dmcrm_tasks where opportunity_id=$1 and title='Confirm website test drive'",[first.opportunity_id])).n,1);
      assert.equal((await one("select repeat_inquiry_id from dmcrm_activities where id=$1",[second.activity_id])).repeat_inquiry_id,second.id);
      const split=()=>one("select dmcrm_review_repeat_inquiry($1,$2,$3,true) id",[org,owner,second.id]);
      const newId=(await split()).id;assert.notEqual(newId,first.opportunity_id);assert.equal((await split()).id,newId);
      assert.equal((await one("select opportunity_id from dmcrm_activities where id=$1",[second.activity_id])).opportunity_id,newId);
      assert.equal((await one("select opportunity_id from dmcrm_website_intake where id=$1",[first.id])).opportunity_id,first.opportunity_id);
      await command({type:"save_appointment",id:crypto.randomUUID(),revision:0,appointment:{customer_id:first.customer_id,opportunity_id:newId,assigned_to:staff,starts_at:"2027-03-09T20:15:00Z",duration_minutes:30,kind:"test_drive",description:"Requested Tuesday after 3 PM"}});
      assert.ok((await one("select completed_at from dmcrm_tasks where opportunity_id=$1 and title='Confirm website test drive'",[newId])).completed_at);
      assert.equal((await one("select completed_at from dmcrm_tasks where opportunity_id=$1 and title='Confirm website test drive'",[first.opportunity_id])).completed_at,null);
    });
    await t.test("staffed hours, recorded call outcome, visit follow-up and text permissions", async () => {
      const {c,o}=await make();
      await pg.query("update dmcrm_customers set phone='2025550149' where id=$1",[c.id]);
      const call=async(body:string)=>command({type:"add_activity",kind:"call",customer_id:c.id,opportunity_id:o.id,body});
      const chat=crypto.randomUUID();
      await pg.query("insert into dmcrm_chat_threads(id,org_id,token_hash,state,visitor_name,last_visitor_at,staff_read_at,customer_id,opportunity_id) values($1,$2,repeat('a',64),'human','Example shopper',now()-interval '1 minute',now(),$3,$4)",[chat,org,c.id,o.id]);
      const chatQueues=async()=>(await one("select dmcrm_chat_alerts_and_waiting($1,$2) result",[org,owner])).result;
      assert.equal((await chatQueues()).alerts.some((m:{id:string})=>m.id===chat),false);
      assert.ok((await chatQueues()).waiting.some((m:{id:string})=>m.id===chat));
      await pg.query("insert into dmcrm_chat_messages(org_id,thread_id,sender,body) values($1,$2,'staff','Here to help.')",[org,chat]);
      assert.equal((await chatQueues()).waiting.some((m:{id:string})=>m.id===chat),false);
      await call("Left voicemail\nCall tomorrow");
      const contacted=()=>one("select count(*)::int n from dmcrm_sales_events where opportunity_id=$1 and event='contacted'",[o.id]);
      assert.equal((await contacted()).n,0);
      await call("Connected\nCustomer is available Thursday");
      assert.equal((await contacted()).n,1);
      const visit=await command({type:"check_in",customer_id:c.id,opportunity_id:o.id});
      await command({type:"check_out",id:visit,follow_up:{reason:"Asking lender",action:"Discuss approved term",due_date:"2027-02-05",assigned_to:staff}});
      assert.equal((await one("select title from dmcrm_tasks where origin_key=$1",["visit:"+visit])).title,"Discuss approved term");
      assert.equal((await one("select dmcrm_staffed_at($1,'2026-12-12 09:00') early, dmcrm_staffed_at($1,'2026-12-12 12:00') staffed, dmcrm_staffed_at($1,'2026-12-14 12:00') monday",[org])).staffed,true);
      const permission=async(action:string)=> (await one("select dmcrm_sms_permission($1,$2,$3,$4,$5) result",[org,owner,c.id,action,"Customer signed at desk on test date"])).result.state;
      assert.equal(await permission("status"),"missing");
      const text=async()=>{const id=crypto.randomUUID();await pg.query("insert into dmcrm_messages(id,org_id,customer_id,opportunity_id,channel,recipient,body,created_by) values($1,$2,$3,$4,'sms','2025550149','Example reply',$5)",[id,org,c.id,o.id,owner]);return id;};
      const id=await text();
      const claim=async(mid:string,actor=owner)=>(await one("select dmcrm_claim_sms($1,$2,$3,0) result",[org,actor,mid])).result;
      await assert.rejects(claim(id),/permission/);
      assert.equal(await permission("allow"),"allowed");
      await assert.rejects(claim(id,sales),/unavailable/);
      assert.equal((await claim(id)).claimed,true);
      assert.equal((await claim(id)).claimed,false);
      const record=(status:string)=>pg.query("select dmcrm_record_sms_result($1,$2,'test-provider-id','+12025550149',$3,'')",[org,id,status]);
      await record("delivered");await record("sent");
      assert.equal((await one("select status from dmcrm_messages where id=$1",[id])).status,"delivered");
      const inbound=(provider:string,text:string)=>pg.query("select dmcrm_receive_sms($1,$2,'+12025550149',$3,now())",[org,provider,text]);
      await inbound("incoming-stop","STOP");await inbound("incoming-stop","STOP");
      assert.equal((await one("select count(*)::int n from dmcrm_messages where provider_id='incoming-stop'")).n,1);
      assert.equal(await permission("status"),"stopped");
      await assert.rejects(claim(await text()),/stopped/);
      await inbound("incoming-start","START");
      assert.equal(await permission("status"),"reply");
    });
    await t.test("marking sold schedules one thank-you for 24 hours later and queues its review invitation only when due", async () => {
      const { c, o } = await make();
      await command({ type: "close_opportunity", id: o.id, outcome: "sold" });
      const job = await one(
        "select j.*,extract(epoch from (j.run_at-j.anchor_at))::int delay_seconds,r.delay_minutes,t.body template_body from dmcrm_workflow_jobs j join dmcrm_workflow_rules r on r.id=j.rule_id join dmcrm_email_templates t on t.id=r.template_id where j.opportunity_id=$1 and t.system_key='sold'",
        [o.id],
      );
      assert.equal(job.delay_seconds, 86400);
      assert.equal(job.delay_minutes, 1440);
      assert.equal(job.template_body, starterEmailTemplates.find(t => t.key === "sold")!.body);
      await prepare();
      assert.equal((await one("select state from dmcrm_workflow_jobs where id=$1", [job.id])).state, "scheduled");
      assert.equal((await one("select count(*)::int n from dmcrm_messages where customer_id=$1", [c.id])).n, 0);
      // Advance this fixture's sale anchor and due time, without sleeping or changing the live clock.
      await pg.query("update dmcrm_workflow_jobs set anchor_at=now()-interval '24 hours',run_at=now() where id=$1", [job.id]);
      await prepare();
      await prepare();
      const queued = await one("select j.state,m.body,m.status from dmcrm_workflow_jobs j join dmcrm_messages m on m.id=j.message_id where j.id=$1", [job.id]);
      assert.equal(queued.state, "queued");
      assert.equal(queued.status, "queued");
      assert.match(queued.body, /Hi Jamie,/);
      assert.match(queued.body, /Ford Fusion/);
      assert.match(queued.body, /Your honest feedback/);
      assert.match(queued.body, /https:\/\/search\.google\.com\/local\/writereview\?placeid=ChIJvzL6lxvRqIkRLEFsYcr3ABM/);
      assert.match(queued.body, /Email preferences:/);
      assert.equal((await one("select count(*)::int n from dmcrm_messages where customer_id=$1 and direction='outbound'", [c.id])).n, 1);
    });
    await t.test(
      "full names stay consistent and profile editing cannot change another user or role",
      async () => {
        const savedOwner = await one(
          "select s.name,s.first_name,s.last_name,m.name as member_name from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id where s.org_id=$1 and s.user_id=$2",
          [org, owner],
        );
        assert.deepEqual(savedOwner, {
          name: "Kyle Kratoville",
          first_name: "Kyle",
          last_name: "Kratoville",
          member_name: "Kyle Kratoville",
        });
        await command(
          {
            type: "save_profile_name",
            id: staff,
            role: "owner",
            profile: { first_name: " Avery ", last_name: "Brooks" },
          },
          sales,
        );
        const changed = await one(
          "select s.name,s.role,m.name as member_name from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id where s.org_id=$1 and s.user_id=$2",
          [org, sales],
        );
        assert.deepEqual(changed, {
          name: "Avery Brooks",
          role: "sales",
          member_name: "Avery Brooks",
        });
        assert.equal(
          (await one("select name from dmcrm_staff where id=$1", [staff])).name,
          "Kyle Kratoville",
        );
        await assert.rejects(
          command({
            type: "save_profile_name",
            profile: { first_name: "Kyle", last_name: "" },
          }),
          /First and last name/,
        );
        await assert.rejects(
          command(
            {
              type: "save_profile_name",
              profile: { first_name: "Avery", last_name: "Brooks" },
            },
            sales,
            other,
          ),
          /Active team membership/,
        );
        await pg.query(
          "update dmcrm_members set active=false where org_id=$1 and user_id=$2",
          [org, sales],
        );
        await assert.rejects(
          command(
            {
              type: "save_profile_name",
              profile: { first_name: "Avery", last_name: "Brooks" },
            },
            sales,
          ),
          /Active team membership/,
        );
        await pg.query(
          "update dmcrm_members set active=true where org_id=$1 and user_id=$2",
          [org, sales],
        );
      },
    );
    await t.test(
      "enrolls future lead steps once and excludes SMS",
      async () => {
        const { c, o } = await make();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where opportunity_id=$1",
              [o.id],
            )
          ).n,
          6,
        );
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_email_outbox b join dmcrm_messages m on m.id=b.message_id where m.customer_id=$1",
              [c.id],
            )
          ).n,
          0,
        );
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_rules where channel='sms'",
            )
          ).n,
          0,
        );
      },
    );
    await t.test(
      "confirmation, reschedule and missed emails replace stale messages without duplicates",
      async () => {
        const { c, o } = await make();
        const id = crypto.randomUUID(),
          starts = new Date(Date.now() + 7 * 86400000).toISOString();
        const ap = {
          customer_id: c.id,
          opportunity_id: o.id,
          assigned_to: staff,
          kind: "test_drive",
          starts_at: starts,
          duration_minutes: 30,
          description: "Return with spouse",
        };
        await command({
          type: "save_appointment",
          id,
          revision: 0,
          appointment: ap,
        });
        await prepare();
        const original = await one(
          "select j.message_id,m.body from dmcrm_workflow_jobs j join dmcrm_messages m on m.id=j.message_id where j.appointment_id=$1 and j.event='appointment_created'",
          [id],
        );
        assert.match(original.body, /appointment\/|test drive/);
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where appointment_id=$1 and event='appointment_created'",
              [id],
            )
          ).n,
          1,
        );
        await command({
          type: "save_appointment",
          id,
          revision: 0,
          appointment: {
            ...ap,
            starts_at: new Date(Date.now() + 8 * 86400000).toISOString(),
          },
        });
        await prepare();
        assert.equal(
          (
            await one(
              "select state from dmcrm_email_outbox where message_id=$1",
              [original.message_id],
            )
          ).state,
          "canceled",
        );
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where appointment_id=$1 and event='appointment_rescheduled' and state='queued'",
              [id],
            )
          ).n,
          1,
        );
        const current = await one(
          "select revision from dmcrm_appointments where id=$1",
          [id],
        );
        await command({
          type: "set_appointment_status",
          id,
          revision: current.revision,
          status: "no_show",
        });
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where appointment_id=$1 and event='no_show' and state='queued'",
              [id],
            )
          ).n,
          1,
        );
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where appointment_id=$1 and event like 'reminder%' and state='scheduled'",
              [id],
            )
          ).n,
          0,
        );
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where appointment_id=$1 and event='no_show'",
              [id],
            )
          ).n,
          1,
        );
      },
    );
    await t.test(
      "reply cancels a queued nurture email before the provider claims it",
      async () => {
        const { c, o } = await make();
        await pg.query(
          "update dmcrm_workflow_jobs set run_at=now(),anchor_at=now()-interval '1 minute' where opportunity_id=$1",
          [o.id],
        );
        await prepare();
        await pg.query(
          "insert into dmcrm_messages(id,org_id,customer_id,opportunity_id,channel,direction,status,recipient,subject,body,created_by) values(gen_random_uuid(),$1,$2,$3,'email','inbound','received','customer@example.invalid','Question','Is it available?',$4)",
          [org, c.id, o.id, owner],
        );
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where opportunity_id=$1 and state in('queued','scheduled')",
              [o.id],
            )
          ).n,
          0,
        );
      },
    );
    await t.test(
      "pause cancels pending work and resume does not resurrect it",
      async () => {
        const { c, o } = await make();
        await command({
          type: "pause_customer_workflows",
          customer_id: c.id,
          paused: true,
        });
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where opportunity_id=$1 and state='canceled'",
              [o.id],
            )
          ).n,
          6,
        );
        await command({
          type: "pause_customer_workflows",
          customer_id: c.id,
          paused: false,
        });
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where opportunity_id=$1 and state='scheduled'",
              [o.id],
            )
          ).n,
          0,
        );
      },
    );
    await t.test(
      "customer link view does not confirm; request is deduplicated and unsubscribe suppresses sends",
      async () => {
        const { c, o } = await make(),
          id = crypto.randomUUID();
        await command({
          type: "save_appointment",
          id,
          revision: 0,
          appointment: {
            customer_id: c.id,
            opportunity_id: o.id,
            assigned_to: staff,
            kind: "return_visit",
            starts_at: new Date(Date.now() + 3 * 86400000).toISOString(),
            duration_minutes: 30,
            description: "",
          },
        });
        await prepare();
        const link = await one(
          "select token from dmcrm_appointment_links where appointment_id=$1",
          [id],
        );
        await one("select dmcrm_public_appointment($1) result", [link.token]);
        assert.equal(
          (await one("select status from dmcrm_appointments where id=$1", [id]))
            .status,
          "scheduled",
        );
        await one("select dmcrm_public_appointment($1,'confirm') result", [
          link.token,
        ]);
        assert.equal(
          (await one("select status from dmcrm_appointments where id=$1", [id]))
            .status,
          "confirmed",
        );
        await one(
          "select dmcrm_public_appointment($1,'request','Tomorrow afternoon please') result",
          [link.token],
        );
        await one(
          "select dmcrm_public_appointment($1,'request','Tomorrow afternoon please') result",
          [link.token],
        );
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_tasks where customer_id=$1 and title='Customer requested an appointment change'",
              [c.id],
            )
          ).n,
          1,
        );
        const contact = await one(
          "select token from dmcrm_workflow_contacts where customer_id=$1",
          [c.id],
        );
        await one("select dmcrm_public_unsubscribe($1,true)", [contact.token]);
        assert.equal(
          (
            await one("select email_opt_out from dmcrm_customers where id=$1", [
              c.id,
            ])
          ).email_opt_out,
          true,
        );
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where customer_id=$1 and state='queued'",
              [c.id],
            )
          ).n,
          0,
        );
      },
    );
    await t.test(
      "rules and deal state enforce ownership, tenant scope and revisions",
      async () => {
        const rule = await one("select * from dmcrm_workflow_rules limit 1");
        await assert.rejects(
          command(
            {
              type: "save_workflow_rule",
              id: rule.id,
              revision: rule.revision,
              rule,
            },
            sales,
          ),
          /Manager access/,
        );
        await assert.rejects(
          command({
            type: "save_workflow_rule",
            id: rule.id,
            revision: 99,
            rule,
          }),
          /Workflow changed/,
        );
        const { o } = await make();
        const old = await one(
          "select revision from dmcrm_deal_progress where id=$1",
          [o.id],
        );
        await command({
          type: "save_deal_progress",
          id: o.id,
          revision: old.revision,
          progress: { ...emptyProgress, stage: "numbers" },
        });
        await assert.rejects(
          command({
            type: "save_deal_progress",
            id: o.id,
            revision: old.revision,
            progress: emptyProgress,
          }),
          /Record changed/,
        );
        await assert.rejects(
          command(
            {
              type: "save_deal_progress",
              id: o.id,
              revision: old.revision + 1,
              progress: emptyProgress,
            },
            sales,
          ),
          /Assigned salesperson/,
        );
        await pg.exec("set role anon");
        await assert.rejects(
          one("select dmcrm_workflow_prepare()"),
          /permission denied/,
        );
        await assert.rejects(
          one("select * from dmcrm_workflow_jobs"),
          /permission denied/,
        );
        await pg.exec("reset role");
      },
    );
    await t.test(
      "overlapping opportunities queue at most one nurture email per customer",
      async () => {
        const { c, o } = await make();
        await pg.query(
          "insert into dmcrm_opportunities(org_id,customer_id,assigned_to) values($1,$2,$3)",
          [org, c.id, staff],
        );
        await pg.query(
          "update dmcrm_workflow_jobs set run_at=now() where customer_id=$1",
          [c.id],
        );
        await prepare();
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_workflow_jobs where customer_id=$1 and state='queued'",
              [c.id],
            )
          ).n,
          1,
        );
      },
    );
    await t.test(
      "custom task automation creates one assigned task and changed rule cancels obsolete actions",
      async () => {
        const id = crypto.randomUUID();
        const rule = {
          name: "Call new inquiry",
          event: "new_lead",
          channel: "task",
          template_id: null,
          task_title: "Call new inquiry",
          delay_minutes: 0,
          enabled: true,
          business_hours: false,
          stop_on_reply: true,
        };
        await command({ type: "save_workflow_rule", id, revision: 0, rule });
        const { c } = await make();
        await prepare();
        await prepare();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_tasks where customer_id=$1 and title='Call new inquiry' and assigned_to=$2",
              [c.id, staff],
            )
          ).n,
          1,
        );
        await command({
          type: "save_workflow_rule",
          id,
          revision: 0,
          rule: { ...rule, delay_minutes: 1440 },
        });
        const next = await make();
        await command({
          type: "save_workflow_rule",
          id,
          revision: 1,
          rule: { ...rule, event: "sold" },
        });
        assert.equal(
          (
            await one(
              "select state from dmcrm_workflow_jobs where rule_id=$1 and customer_id=$2",
              [id, next.c.id],
            )
          ).state,
          "canceled",
        );
        await command({ type: "delete_workflow_rule", id, revision: 2 });
      },
    );
    await t.test(
      "prep estimates stay separate from posted costs, funding requires a date, and another tenant cannot change records",
      async () => {
        const vehicle = await one(
          "insert into dmcrm_inventory(org_id,year,make,model,stock_number,vin,cost,price,mileage,acquired_on) values($1,2020,'Ford','Fusion',$2,$3,5000,7500,100000,current_date) returning id",
          [
            org,
            "TEST-" + crypto.randomUUID().slice(0, 8),
            crypto.randomUUID().replaceAll("-", "").slice(0, 17).toUpperCase(),
          ],
        );
        const prep = {
          ...emptyPrep,
          stage: "repair",
          items: [
            {
              id: crypto.randomUUID(),
              description: "Tires",
              vendor: "Test vendor",
              amount: 250,
              due_on: "",
              done: true,
            },
          ],
        };
        await command({type:"save_inventory_prep",id:vehicle.id,revision:0,prep,sync_recon:false});
        await assert.rejects(command({type:"save_inventory_prep",id:vehicle.id,revision:0,prep,sync_recon:true}), /Preparation items are estimates/);
        assert.equal(Number((await one("select recon from dmcrm_inventory where id=$1",[vehicle.id])).recon),0);
        await assert.rejects(command({type:"save_inventory_prep",id:vehicle.id,revision:1,prep,sync_recon:false},sales), /Manager access/);
        const { o } = await make();
        await assert.rejects(
          command({
            type: "save_deal_progress",
            id: o.id,
            revision: 0,
            progress: { ...emptyProgress, funding: "funded" },
          }),
          /Enter the funded date/,
        );
        await command({
          type: "save_deal_progress",
          id: o.id,
          revision: 0,
          progress: {
            ...emptyProgress,
            funding: "funded",
            funded_on: "2026-10-27",
          },
        });
        await pg.query(
          "insert into dmcrm_members(org_id,user_id,name,role) values($1,$2,'Other owner','owner')",
          [other, owner],
        );
        await pg.query(
          "insert into dmcrm_staff(org_id,user_id,name,email,role) values($1,$2,'Other owner','other@example.invalid','owner')",
          [other, owner],
        );
        await assert.rejects(
          command(
            {
              type: "save_deal_progress",
              id: o.id,
              revision: 1,
              progress: emptyProgress,
            },
            owner,
            other,
          ),
          /Assigned salesperson/,
        );
      },
    );
    await t.test(
      "push only targets authorized users and a deactivated member cannot claim a queued alert",
      async () => {
        await pg.query(
          "insert into dmcrm_push_subscriptions(org_id,user_id,endpoint,keys) values($1,$2,'https://fcm.googleapis.com/test-owner','{}'),($1,$3,'https://fcm.googleapis.com/test-sales','{}')",
          [org, owner, sales],
        );
        const { o } = await make();
        assert.equal(
          (
            await one(
              "select count(*)::int n from dmcrm_push_jobs where opportunity_id=$1",
              [o.id],
            )
          ).n,
          1,
        );
        await pg.query(
          "update dmcrm_members set active=false where org_id=$1 and user_id=$2",
          [org, owner],
        );
        const claims = await pg.query("select * from dmcrm_push_claim()");
        assert.equal(claims.rows.length, 0);
        await pg.query(
          "update dmcrm_members set active=true where org_id=$1 and user_id=$2",
          [org, owner],
        );
      },
    );
    await t.test(
      "signed-in workspace queries match the migrated schema for both roles",
      async () => {
        // Run the actual Supabase query builder against the real migrated tables.
        // Only transport is replaced: generated select/filter/order expressions
        // are executed by PostgreSQL, including tables with composite keys.
        const identifier = (value: string) => {
          assert.match(value, /^[a-z_][a-z0-9_]*$/);
          return `"${value}"`;
        };
        const d = createClient("https://workspace.test", "test-key", {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            fetch: async (input) => {
              const url = new URL(String(input));
              const table = url.pathname.split("/").at(-1)!;
              assert.ok(table.startsWith("dmcrm_"));
              const columns = url.searchParams.get("select") || "*";
              const selected =
                columns === "*"
                  ? "*"
                  : columns.split(",").map(identifier).join(",");
              const args: string[] = [],
                filters: string[] = [];
              for (const [key, value] of url.searchParams) {
                if (["select", "order", "limit", "offset"].includes(key))
                  continue;
                if (value === "is.null")
                  filters.push(`${identifier(key)} is null`);
                else {
                  assert.ok(value.startsWith("eq."));
                  args.push(value.slice(3));
                  filters.push(`${identifier(key)}=$${args.length}`);
                }
              }
              const order = url.searchParams.get("order")?.split(".")[0];
              const limit = Number(url.searchParams.get("limit") || 1000);
              const offset = Number(url.searchParams.get("offset") || 0);
              assert.ok(
                Number.isSafeInteger(limit) && Number.isSafeInteger(offset),
              );
              try {
                const result = await pg.query(
                  `select ${selected} from ${identifier(table)}${filters.length ? " where " + filters.join(" and ") : ""}${order ? " order by " + identifier(order) : ""} limit ${limit} offset ${offset}`,
                  args,
                );
                return Response.json(result.rows);
              } catch (error) {
                const e = error as { message: string; code: string };
                return Response.json(
                  {
                    message: e.message,
                    code: e.code,
                    details: null,
                    hint: null,
                  },
                  { status: 400 },
                );
              }
            },
          },
        });
        const broken = await d
          .from("dmcrm_workflow_pauses")
          .select("*")
          .order("id");
        assert.equal(
          broken.error?.code,
          "42703",
          "reproduces the production failure",
        );
        for (const role of ["owner", "sales"] as const) {
          const records = await readWorkspaceRecords(d, {
            org_id: org,
            staff_id: staff,
            role,
          });
          assert.ok(
            workspaceTables.every((table) => Array.isArray(records[table])),
          );
          assert.ok(records.customers.length > 0);
          assert.ok(records.workflow_pauses!.length > 0);
          if (role === "sales") {
            assert.equal(records.trades!.length, 0);
            assert.ok(
              records.tasks.every((task) => task.assigned_to === staff),
            );
            assert.ok(records.staff.every((member) => !("phone" in member)));
          }
        }
      },
    );
    await t.test(
      "release verification runs entirely inside a rollback",
      async () => {
        await pg.exec("begin");
        try {
          await verifyWorkflows({
            query: (sql: string, args: unknown[] = []) => pg.query(sql, args),
          });
        } finally {
          await pg.exec("rollback");
        }
      },
    );
  } finally {
    await pg.close();
  }
});
test("Work Today ownership, matching and first human response exclude automatic messages", () => {
  const ws = demoWorkspace(),
    c = ws.customers[0],
    o = ws.opportunities.find((o) => o.customer_id === c.id)!;
  const now = new Date();
  o.created_at = new Date(now.getTime() - 3600000).toISOString();
  o.status = "new";
  ws.activities = [];
  ws.visits = [];
  ws.appointments = [];
  ws.messages = [
    {
      id: crypto.randomUUID(),
      org_id: ws.org.id,
      customer_id: c.id,
      opportunity_id: o.id,
      channel: "email",
      direction: "outbound",
      status: "sent",
      recipient: c.email,
      subject: "Thanks",
      body: "Automated",
      created_by: "00000000-0000-4000-8000-000000000000",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      quote_id: null,
      task_id: null,
      revision: 0,
    },
  ];
  const report = salesFunnel(ws, dayKey(o.created_at), dayKey(now));
  assert.equal(report.summary.contacted, 0);
  assert.equal(report.summary.responseMinutes, null);
  assert.ok(
    workToday(ws, now).some(
      (r) => r.kind === "lead" && r.opportunity_id === o.id,
    ),
  );
  const stock = ws.inventory.find((v) => v.status === "in_stock")!;
  const p = {
    ...emptyPreferences,
    id: c.id,
    org_id: ws.org.id,
    revision: 0,
    max_price: stock.price - 1,
    make: stock.make,
  };
  assert.ok(!matchInventory(p, [stock]).length);
  p.max_price = stock.price;
  assert.equal(matchInventory(p, [stock]).length, 1);
  stock.status = "sold";
  assert.equal(matchInventory(p, [stock]).length, 0);
});
