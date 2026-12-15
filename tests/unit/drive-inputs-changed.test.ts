import { describe, expect, it, vi } from "vitest";

describe("getReportDriveStatus inputsChangedSinceBackup", () => {
  it("flags source uploads after the last successful backup", async () => {
    const backupAt = "2026-12-10T00:00:00.000Z";
    const newerDoc = "2026-12-14T00:00:00.000Z";

    const supabase = {
      from(table: string) {
        if (table === "report_runs") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "r1",
                    status: "saved_to_drive",
                    property_id: "p1",
                    saved_to_drive_at: backupAt,
                    drive_file_id: "file-1",
                    drive_web_view_link: "https://drive.example/file-1",
                    drive_backup_error: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "properties") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    drive_folder_id: "folder-1",
                    drive_folder_name: "Property",
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "report_snapshots") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        version: 1,
                        generated_file_path: "org/reports/r1/final-v1.pdf",
                        drive_file_id: "file-1",
                        drive_confirmed_at: backupAt,
                        drive_web_view_link: "https://drive.example/file-1",
                        drive_file_name: "v1.pdf",
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "source_documents") {
          return {
            select: () => ({
              eq: () => ({
                gt: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [{ created_at: newerDoc }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "comparable_properties") {
          return {
            select: () => ({
              eq: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      },
    };

    vi.resetModules();
    const { getReportDriveStatus } = await import("@/lib/google-drive/backup");
    const status = await getReportDriveStatus(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      supabase as any,
      "r1",
    );
    expect(status.reportStatus).toBe("saved_to_drive");
    expect(status.finalPdfStored).toBe(true);
    expect(status.inputsChangedSinceBackup).toBe(true);
    expect(status.canBackup).toBe(false);
  });

  it("stays false when no newer sources exist after backup", async () => {
    const backupAt = "2026-12-14T00:00:00.000Z";
    const supabase = {
      from(table: string) {
        if (table === "report_runs") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "r1",
                    status: "saved_to_drive",
                    property_id: "p1",
                    saved_to_drive_at: backupAt,
                    drive_file_id: "file-1",
                    drive_web_view_link: null,
                    drive_backup_error: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "properties") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { drive_folder_id: "folder-1", drive_folder_name: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "report_snapshots") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        version: 2,
                        generated_file_path: "org/reports/r1/final-v2.pdf",
                        drive_file_id: "file-1",
                        drive_confirmed_at: backupAt,
                        drive_web_view_link: null,
                        drive_file_name: "v2.pdf",
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "source_documents") {
          return {
            select: () => ({
              eq: () => ({
                gt: () => ({
                  order: () => ({
                    limit: async () => ({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "comparable_properties") {
          return {
            select: () => ({
              eq: () => ({
                limit: async () => ({
                  data: [{ id: "c1" }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "comparable_unit_data") {
          return {
            select: () => ({
              in: () => ({
                eq: () => ({
                  gt: () => ({
                    limit: async () => ({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      },
    };

    vi.resetModules();
    const { getReportDriveStatus } = await import("@/lib/google-drive/backup");
    const status = await getReportDriveStatus(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      supabase as any,
      "r1",
    );
    expect(status.inputsChangedSinceBackup).toBe(false);
    expect(status.snapshotVersion).toBe(2);
  });
});
