-- =================== فهارس top_students ===================
-- ملاحظة: الرتبة قد تتكرر عمدًا داخل نفس الصف (تعادل/مكرر)، لذلك لا يوجد
-- قيد فريد على (grade, rank). نُبقي فهرسًا عاديًا للأداء فقط.
-- هذا الملف يحذف أي قيد فريد قديم إن وُجد.

-- 1. إزالة أي unique index قديم على (grade, rank)
drop index if exists public.uq_top_students_grade_rank;

-- 2. فهرس عادي للأداء (الترتيب والفلترة)
create index if not exists idx_top_students_grade_rank
on public.top_students (grade, rank);

-- 3. فهرس للترتيب التنازلي حسب تاريخ الإنشاء
create index if not exists idx_top_students_created_at
on public.top_students (created_at desc);
