import CircleView from "@/components/CircleView";

export default async function CirclePage({
  params,
}: {
  params: Promise<{ circleId: string }>;
}) {
  const { circleId } = await params;
  return <CircleView circleId={circleId} />;
}
