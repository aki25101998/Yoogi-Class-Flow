import VenueDetailsClient from './VenueDetailsClient';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Chi tiết Địa điểm - Yoogi',
};

export default async function VenueDetailsPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  return <VenueDetailsClient venueId={venueId} />;
}
