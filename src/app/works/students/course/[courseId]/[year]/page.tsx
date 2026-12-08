import type { Metadata } from "next";
import { getCourseWorksByYear } from "@/lib/supabase/queries";
import CourseWorksListPage from "@/frontend/public/works/CourseWorksListPage";

type Props = { params: Promise<{ courseId: string; year: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const routeParams = await params;
  const courseId = decodeURIComponent(routeParams.courseId);
  const year = decodeURIComponent(routeParams.year);
  return {
    title: `ผลงานรายวิชา ${courseId} ปีการศึกษา ${year}`,
    description: `ผลงานรายวิชา ${courseId} ปีการศึกษา ${year}`,
  };
}

export default async function Page({ params }: Props) {
  const routeParams = await params;
  const courseId = decodeURIComponent(routeParams.courseId);
  const year = decodeURIComponent(routeParams.year);
  const works = await getCourseWorksByYear(courseId, year).catch(() => []);

  return <CourseWorksListPage courseId={courseId} year={year} works={works} />;
}
