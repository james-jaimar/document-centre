/** Use the caller's authenticated client, never the service-role client. */
export async function canAccessPrintFloorJob(
  caller: { rpc: (name: string, args: { p_job_id: string }) => PromiseLike<{ data: unknown; error: unknown }> },
  jobId: string,
): Promise<boolean> {
  const { data, error } = await caller.rpc("printfloor_can_access_job", { p_job_id: jobId });
  return !error && data === true;
}