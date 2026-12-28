import test from "node:test";
import assert from "node:assert/strict";
import { reviewSession } from "./fixtures/controlReview.mjs";
import { byCheckTime, newRunId } from "../../src/components/comparison/reviewTools.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { importBackup, exportBackup } from "../../src/components/comparison/backup.ts";
import { runToken } from "../../src/components/comparison/filters.ts";
import { archiveRecord, archiveReview, readArchivedRun } from "../../src/components/comparison/runArchive.ts";
import { parseReportManifest, reportManifest } from "../../src/components/comparison/runReportFiles.ts";

test("private archive keeps the original comparison, reports and later replies separate from source files", () => {
  for (const single of [false, true]) {
    const session = reviewSession(single);
    session.id = newRunId(...JSON.parse(session.id));
    session.libraryYaml = "private source data";
    session.result.meta.b.sources = [{ path: "private source data" }];
    session.result.artifacts.push(
      { ...session.result.artifacts[0], key: "schematic_clean_b", name: "input.pdf" },
      { key: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        name: "report.xlsx", bytes: new ArrayBuffer(4194305) },
    );
    const row = JSON.parse(JSON.stringify(archiveRecord("test", session, reportManifest(session))));
    assert.doesNotMatch(JSON.stringify(row), /private source data|input\.pdf|artifacts|libraryYaml/);
    assert.deepEqual(parseReportManifest(row.files).map(file => [file.key, file.parts]), [["schematic", 1], ["xlsx", 2]]);
    session.replies.test = { disp: "修改", owner: "", target_rev: "", note: "review", filled: "" };
    const result = readArchivedRun({ ...row, ...archiveReview(session) });
    assert.deepEqual(result.result.rows, session.result.rows);
    assert.deepEqual(result.replies, session.replies);
    assert.deepEqual(result.result.ctrlPull, session.result.ctrlPull);
    assert.throws(() => readArchivedRun({ ...row, run_code: "wrong" }));
    assert.throws(() => parseReportManifest([{ ...row.files[0], name: "../report.pdf" }]));
  }
});

test("repeated comparisons retain distinct links and backup identities without renaming the board", async () => {
  const legacy = reviewSession();
  const fields = JSON.parse(legacy.id);
  const first = { ...legacy, id: newRunId(...fields) };
  const second = { ...legacy, id: newRunId(...fields) };
  assert.notEqual(runToken(first.id), runToken(second.id));
  assert.equal([legacy, first].sort(byCheckTime)[0], first);
  for (const snapshot of [legacy, first, second]) {
    const restored = await importBackup(new File([await exportBackup(snapshot)], "run.autocheck.zip"));
    assert.equal(restored.id, snapshot.id);
    assert.equal(restored.projectName, legacy.projectName);
  }
  for (const id of [newRunId("another", fields[1], fields[2]), newRunId(fields[0], fields[2], fields[1]),
    JSON.stringify([...fields, "bad-id"]), JSON.stringify([...JSON.parse(first.id), "extra"])]) {
    assert.throws(() => parseSessionSnapshot({ ...first, id }), /識別碼/);
  }
});
