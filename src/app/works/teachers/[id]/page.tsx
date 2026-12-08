import { getTeacherWorkById } from "@/lib/supabase/queries";
import TeacherWorkDetailPage from "@/frontend/public/works/TeacherWorkDetailPage";

type Props = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: Props) {
  const routeParams = await params;
  const work = await getTeacherWorkById(routeParams.id).catch(() => null);
  return {
    title: work ? `${work.title} | ผลงานอาจารย์` : "ผลงานอาจารย์",
    description: work?.description ?? "รายละเอียดผลงานอาจารย์ สาขาเทคโนโลยีสารสนเทศ RMUTT",
  };
}

export default async function Page({ params }: Props) {
  return <TeacherWorkDetailPage params={await params} />;
}
