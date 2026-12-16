-- 028: استيراد/استبدال أسئلة الامتحان كعملية ذرّية واحدة.
--
-- الهدف: إنهاء مشكلة الإضافة سؤالًا-بسؤال والتكرار وفساد الترتيب عند إعادة الاستيراد.
-- تُستدعى من:
--   POST /exams/:id/questions/import   (mode = replace | append)
--   DELETE /exams/:id/questions
-- الحذف والإدخال يحدثان داخل نفس المعاملة، فأي خطأ لا يترك الامتحان نصف مكتمل.

create or replace function public.replace_exam_questions(
  p_exam_id bigint,
  p_questions jsonb,
  p_mode text default 'replace'
)
returns table (exam_id bigint, questions_count bigint)
language plpgsql
set search_path = public
as $$
declare
  v_mode text := coalesce(nullif(trim(p_mode), ''), 'replace');
  v_count integer := 0;
  v_offset integer := 0;
begin
  if v_mode not in ('replace', 'append') then
    raise exception 'INVALID_MODE';
  end if;

  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'QUESTIONS_NOT_ARRAY';
  end if;

  if jsonb_array_length(p_questions) = 0 then
    raise exception 'QUESTIONS_EMPTY';
  end if;

  if not exists (select 1 from public.exams where id = p_exam_id) then
    raise exception 'EXAM_NOT_FOUND';
  end if;

  if v_mode = 'replace' then
    delete from public.questions where exam_id = p_exam_id;
  else
    -- append: نبدأ بعد آخر ترتيب موجود حتى لا يتكرر order مع الأسئلة القديمة.
    select coalesce(max("order"), 0) into v_offset
    from public.questions
    where exam_id = p_exam_id;
  end if;

  insert into public.questions (
    exam_id,
    text,
    text_en,
    options,
    correct_index,
    image,
    "order",
    question_type,
    points,
    explanation,
    explanation_en
  )
  select
    p_exam_id,
    coalesce(q->>'text', ''),
    coalesce(q->>'textEn', ''),
    coalesce(q->'options', '[]'::jsonb),
    coalesce((q->>'correctIndex')::integer, -1),
    coalesce(q->>'image', ''),
    coalesce((q->>'order')::integer, 0) + v_offset,
    case when q->>'type' = 'essay' then 'essay' else 'mcq' end,
    coalesce((q->>'points')::integer, 1),
    coalesce(q->>'explanation', ''),
    coalesce(q->>'explanationEn', '')
  from jsonb_array_elements(p_questions) as q;

  get diagnostics v_count = row_count;

  return query select p_exam_id, v_count::bigint;
end;
$$;

create or replace function public.delete_exam_questions(p_exam_id bigint)
returns table (deleted_count bigint)
language plpgsql
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  delete from public.questions where exam_id = p_exam_id;
  get diagnostics v_count = row_count;
  return query select v_count::bigint;
end;
$$;

revoke all on function public.replace_exam_questions(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function public.delete_exam_questions(bigint) from public, anon, authenticated;

grant execute on function public.replace_exam_questions(bigint, jsonb, text) to service_role;
grant execute on function public.delete_exam_questions(bigint) to service_role;
