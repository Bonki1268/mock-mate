import { generateForInterview } from '@/server/services/interview-generation';
import type { GenerateInterviewJob } from '@/server/jobs/queue';

export async function handleGenerateInterview({ interviewId }: GenerateInterviewJob) {
  await generateForInterview(interviewId);
}
