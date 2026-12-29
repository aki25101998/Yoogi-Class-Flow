import { redirect } from 'next/navigation';

export default async function MembersRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; view?: string }>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams();
  if (params.invite === '1') query.set('invite', '1');
  if (params.view === 'coaches') query.set('view', 'coaches');
  const suffix = query.toString();
  redirect(suffix ? `/coaches?${suffix}` : '/coaches');
}
