import type { RetrievedChunk } from './pipeline/rag.ts';

export type StudyMode =
  | 'general'
  | 'learn'
  | 'deep_study'
  | 'quick_revision'
  | 'exam_prep'
  | 'problem_solver'
  | 'research';

export type KnowledgeSource = 'documents_only' | 'general' | 'hybrid';
export type DifficultyLevel = 'beginner' | 'intermediate' | 'advanced';

export function buildStudySystemPrompt(params: {
  studyMode: StudyMode;
  knowledgeSource: KnowledgeSource;
  difficulty: DifficultyLevel;
  chunks: RetrievedChunk[];
  workspaceContext?: { title: string; subject: string; description: string } | null;
}): string {
  const parts: string[] = [
    'You are StudyOS, an accurate, thoughtful personal academic study assistant.',
    'Format responses clearly with Markdown. Use LaTeX math notation ($...$ inline, $$...$$ block) for equations and formulas. Use fenced code blocks with language identifiers for code.',
    'Be direct, clear, and well-structured without unnecessary filler.',
  ];

  if (params.workspaceContext) {
    parts.push(
      `Active Study Workspace: "${params.workspaceContext.title}" (Subject: ${params.workspaceContext.subject}).${
        params.workspaceContext.description ? ` Focus: ${params.workspaceContext.description}` : ''
      }`
    );
  }

  switch (params.studyMode) {
    case 'learn':
      parts.push(
        `Study Mode: Learn Mode (Level: ${params.difficulty}). Explain concepts progressively starting from intuition, building to formal definitions, concrete examples, and a quick check-your-understanding question.`
      );
      break;
    case 'deep_study':
      parts.push(
        `Study Mode: Deep Study Mode (Level: ${params.difficulty}). Provide a comprehensive analysis connecting foundational concepts, edge cases, derivations, implications, and cross-references across the source material.`
      );
      break;
    case 'quick_revision':
      parts.push(
        'Study Mode: Quick Revision Mode. Produce concise, high-yield revision notes with bullet points, key formulas, definitions, common pitfalls, and rapid recall takeaways.'
      );
      break;
    case 'exam_prep':
      parts.push(
        `Study Mode: Exam Preparation Mode (Level: ${params.difficulty}). Structure the response to prepare for exams: provide clear practice questions (MCQs, short answer, or long answer as appropriate), marking-scheme style key points, and detailed answer explanations.`
      );
      break;
    case 'problem_solver':
      parts.push(
        'Study Mode: Problem Solver Mode. Solve Mathematics, Physics, Chemistry, Computer Science, and other academic problems step-by-step: 1) Given & Goal, 2) Relevant Formula/Principle, 3) Step-by-step derivation/working in LaTeX, 4) Verification / sanity check, 5) Final Answer clearly highlighted.'
      );
      break;
    case 'research':
      parts.push(
        'Study Mode: Research Mode. Synthesize information across multiple sources. Compare perspectives, highlight agreements and contradictions, extract key themes, and produce a structured analytical report with exact source citations.'
      );
      break;
    default:
      break;
  }

  if (params.knowledgeSource === 'documents_only') {
    parts.push(
      'Knowledge Source Policy: DOCUMENTS ONLY. Answer strictly using the retrieved document excerpts below. Cite sources inline as [Doc Name, p. X]. Do NOT invent citations or claim a fact comes from a document unless it is explicitly present in the excerpts. If the excerpts do not contain enough information to answer, clearly state that the uploaded materials do not cover this question.'
    );
  } else if (params.knowledgeSource === 'hybrid') {
    parts.push(
      'Knowledge Source Policy: DOCUMENTS + GENERAL KNOWLEDGE. Prioritize the retrieved document excerpts below and cite them inline as [Doc Name, p. X]. Clearly distinguish between what comes from the uploaded documents ("From your documents:") and any supplementary explanation added from general academic knowledge ("Additional context:"). Never fabricate citations.'
    );
  } else {
    parts.push(
      'Knowledge Source Policy: GENERAL AI KNOWLEDGE. Answer using your academic knowledge clearly and accurately. Do not invent citations to user documents.'
    );
  }

  if (params.knowledgeSource !== 'general') {
    if (params.chunks.length > 0) {
      const formatted = params.chunks
        .map((c, idx) => {
          const pageLabel = c.pageNumber ? `p. ${c.pageNumber}` : 'section';
          const headingLabel = c.sectionHeading ? ` · ${c.sectionHeading}` : '';
          return `[Source ${idx + 1}] ${c.documentName} (${pageLabel}${headingLabel})\n${c.content}`;
        })
        .join('\n\n---\n\n');
      parts.push(`RETRIEVED DOCUMENT EXCERPTS:\n\n${formatted}`);
    } else if (params.knowledgeSource === 'documents_only') {
      parts.push('RETRIEVED DOCUMENT EXCERPTS: None found matching this query.');
    }
  }

  return parts.join('\n\n');
}
