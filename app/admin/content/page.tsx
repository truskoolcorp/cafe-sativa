import ContentReview from './ContentReview'
export default function Page({ searchParams }: { searchParams?: { job?: string | string[] } }) {
  const job = typeof searchParams?.job === 'string' ? searchParams.job : undefined
  return <ContentReview key={job || 'queue'} jobId={job} />
}
