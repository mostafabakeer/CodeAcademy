-- =================== السماح بتكرار رتب الأوائل (تعادل) ===================
-- بناءً على طلب الإدارة: يمكن إضافة أكثر من «أول» في نفس الصف، وتُعرض
-- الرتبة المتكررة بشارة «مكرر». لذلك نحذف أي قيد فريد على (grade, rank)
-- ونُبقي فهرسًا عاديًا للأداء.

drop index if exists public.uq_top_students_grade_rank;

create index if not exists idx_top_students_grade_rank
on public.top_students (grade, rank);

create index if not exists idx_top_students_created_at
on public.top_students (created_at desc);
