import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { ArchivePage, ArchiveStore } from "./bomCompareArchive";

type Schema = {
  Tables: {
    bom_compare_snapshot_pages: { Row: ArchivePage; Insert: ArchivePage; Update: never; Relationships: [] };
  };
  Views: {
    bom_compare_runs: { Row: Pick<ArchivePage, "board_id" | "mode" | "run_id" | "revision">; Relationships: [] };
  };
  Functions: Record<string, never>;
};

const db = supabase as unknown as SupabaseClient<{ workspace: Schema }, "workspace">;

export const archiveStore: ArchiveStore = {
  async saved(board, mode, run, revision) {
    let query = db.from("bom_compare_runs").select("run_id,revision").eq("board_id", board).eq("mode", mode);
    if (run) query = query.eq("run_id", run);
    if (revision) query = query.eq("revision", revision);
    const { data, error } = await query.abortSignal(AbortSignal.timeout(30000));
    if (error) throw error;
    return data;
  },
  async append(page) {
    const { error } = await db.from("bom_compare_snapshot_pages").upsert(page, {
      onConflict: "board_id,mode,run_id,revision,page_index", ignoreDuplicates: true,
    }).abortSignal(AbortSignal.timeout(60000));
    if (error) throw error;
  },
};
