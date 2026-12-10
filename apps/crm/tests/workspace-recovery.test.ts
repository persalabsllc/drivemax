import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID, createHash } from "node:crypto";
import {
  readFile,
  readdir,
  mkdtemp,
  rm,
  mkdir,
  copyFile,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PDFDocument } from "pdf-lib";
import { PGlite } from "@electric-sql/pglite";

const org = "d5a1c100-0000-4000-8000-000000000001";
const hash = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
test("upgrade and recover a previously sold deal, title trail, receipt, check, and archived PDF in isolation", async () => {
  const work = await mkdtemp(join(tmpdir(), "dmcrm-recovery-"));
  const original = new PGlite();
  let restored: PGlite | undefined;
  try {
    await original.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');
      create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    for (const file of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await original.exec(
        await readFile(
          new URL("../../../supabase/migrations/" + file, import.meta.url),
          "utf8",
        ),
      );
    const actor = randomUUID(),
      buyer = randomUUID(),
      opp = randomUUID();
    await original.query(
      "insert into auth.users(id,email) values($1,'recovery@example.invalid')",
      [actor],
    );
    await original.query(
      "insert into staff(id,email,name,role) values($1,'recovery@example.invalid','Recovery Fixture','owner')",
      [actor],
    );
    const migrations = (await readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort();
    const migrate = async (file: string) =>
      original.exec(
        await readFile(new URL("../db/" + file, import.meta.url), "utf8"),
      );
    for (const file of migrations.filter((f) => Number(f.slice(0, 3)) <= 50))
      await migrate(file);
    await original.query(
      "insert into dmcrm_customers(id,org_id,name) values($1,$2,'Sample Buyer')",
      [buyer, org],
    );
    await original.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,vehicle_interest) values($1,$2,$3,'Sample sedan')",
      [opp, org, buyer],
    );
    await original.query("select dmcrm_command($1,$2,$3::jsonb)", [
      org,
      actor,
      JSON.stringify({ type: "close_opportunity", id: opp, outcome: "sold" }),
    ]);
    const {
      rows: [sale],
    } = await original.query<{ id: string }>(
      "select id from dmcrm_sales where opportunity_id=$1",
      [opp],
    );
    const {
      rows: [title],
    } = await original.query<{ id: string }>(
      "select id from dmcrm_title_cases where sale_id=$1",
      [sale.id],
    );
    await original.query(
      "insert into dmcrm_title_events(org_id,case_id,event,actor_name) values($1,$2,'Sample DMV receipt filed','Recovery Fixture')",
      [org, title.id],
    );
    const {
      rows: [account],
    } = await original.query<{ id: string }>(
      "select id from dmcrm_check_accounts where org_id=$1 order by id limit 1",
      [org],
    );
    const ck = randomUUID(),
      doc = randomUUID(),
      receipt = randomUUID();
    await original.query(
      `insert into dmcrm_checks(id,org_id,account_id,account_name,account_last4,check_number,payee,amount_cents,check_date,created_by,reference)
      values($1,$2,$3,'Sample operating','0000',841,'Sample vendor',2500,current_date,$4,'Sample deal check')`,
      [ck, org, account.id, actor],
    );
    await original.query(
      `insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,created_by)
      values($1,$2,$3,'customer',250,current_date,'Check','Sample receipt',$4)`,
      [receipt, org, sale.id, actor],
    );
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Sample signed-original recovery fixture");
    const bytes = await pdf.save();
    const objectKey = doc + ".pdf",
      digest = hash(bytes);
    await original.query(
      `insert into dmcrm_deal_files(id,org_id,customer_id,opportunity_id,name,kind,size,mime,path,created_by,sha256)
      values($1,$2,$3,$4,'Sample original.pdf','signed',$5,'application/pdf',$6,$7,$8)`,
      [doc, org, buyer, opp, bytes.length, objectKey, actor, digest],
    );
    for (const file of migrations.filter((f) => Number(f.slice(0, 3)) > 50))
      await migrate(file);

    // Equal command retries commit one result. Different contents cannot reuse the same receipt.
    const requestId = randomUUID();
    const cmd = {
      type: "add_activity",
      customer_id: buyer,
      kind: "note",
      body: "Isolated restore rehearsal",
    };
    const execute = (body: typeof cmd) =>
      original.query<{ id: string }>(
        "select dmcrm_command_once($1,$2,$3,$4::jsonb) id",
        [org, actor, requestId, JSON.stringify(body)],
      );
    const first = await execute(cmd),
      again = await execute(cmd);
    assert.equal(first.rows[0].id, again.rows[0].id);
    assert.equal(
      (
        await original.query("select id from dmcrm_activities where body=$1", [
          cmd.body,
        ])
      ).rows.length,
      1,
    );
    await assert.rejects(
      execute({ ...cmd, body: "Different command" }),
      /different details/,
    );

    // Keep the object backup separate from the DB image as in Supabase Storage.
    for (const dir of ["objects", "backup", "restored"])
      await mkdir(join(work, dir));
    await writeFile(join(work, "objects", objectKey), bytes);
    await copyFile(
      join(work, "objects", objectKey),
      join(work, "backup", objectKey),
    );
    const image = await original.dumpDataDir();
    await original.close();
    await rm(join(work, "objects"), { recursive: true });
    restored = new PGlite({ loadDataDir: image });
    await copyFile(
      join(work, "backup", objectKey),
      join(work, "restored", objectKey),
    );
    const {
      rows: [jacket],
    } = await restored.query<{
      path: string;
      sha256: string;
      amount: string;
      amount_cents: number;
      event: string;
      sold_on: string;
    }>(
      `
      select f.path,f.sha256,r.amount,c.amount_cents,e.event,s.sold_on from dmcrm_sales s
      join dmcrm_deal_files f on f.org_id=s.org_id and f.opportunity_id=s.opportunity_id
      join dmcrm_title_cases t on t.org_id=s.org_id and t.sale_id=s.id
      join dmcrm_title_events e on e.org_id=t.org_id and e.case_id=t.id and e.event=$1
      join dmcrm_money_entries r on r.org_id=s.org_id and r.sale_id=s.id and r.id=$2
      join dmcrm_checks c on c.org_id=s.org_id and c.id=$3
      where s.id=$4 and f.id=$5 and s.status='sold'`,
      ["Sample DMV receipt filed", receipt, ck, sale.id, doc],
    );
    assert.ok(jacket.sold_on);
    assert.equal(Number(jacket.amount), 250);
    assert.equal(jacket.amount_cents, 2500);
    const recovered = await readFile(join(work, "restored", jacket.path));
    assert.equal(hash(recovered), jacket.sha256);
    assert.equal((await PDFDocument.load(recovered)).getPageCount(), 1);
  } finally {
    if (!original.closed) await original.close();
    await restored?.close();
    await rm(work, { recursive: true, force: true });
  }
});
