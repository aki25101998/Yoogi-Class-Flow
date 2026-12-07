import ClassDetailsClient from './ClassDetailsClient';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Chi tiết Lớp học - Yoogi',
};

export default async function ClassDetailsPage({ params }: { params: Promise<{ venueId: string; classId: string }> }) {
  const { venueId, classId } = await params;
  return <ClassDetailsClient venueId={venueId} classId={classId} />;
}
