export async function fetchStatus(jobId: string): Promise<string> {
  const response = await fetch(`https://jobs.internal/${encodeURIComponent(jobId)}/status`);
  return response.text();
}
