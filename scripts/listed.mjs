// The repos Flisk Ranker already lists, in lower case. The hourly seeders skip these, so each known repo does not cost
// a Worker request every hour (the account shares 100,000 a day). If the list does not answer, the set is empty and
// every repo is submitted: the API skips the listed ones itself.
export async function listed(fetchFn, base) {
  try {
    const res = await fetchFn(`${base}/api/repos`);
    if (!res.ok) return new Set();
    return new Set((await res.json()).map((p) => String(p.repo).toLowerCase()));
  } catch {
    return new Set();
  }
}
