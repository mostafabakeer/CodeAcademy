import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import Navbar from './components/Navbar';
import ProtectedRoute from './components/ProtectedRoute';
import SubscriberGate from './components/SubscriberGate';
import PageErrorBoundary from './components/PageErrorBoundary';
import ErrorBoundary from './components/ErrorBoundary';
import UploadNotifications from './components/UploadNotifications';
import InstallPrompt from './components/InstallPrompt';
import NotificationPrompt from './components/NotificationPrompt';
import { useLang } from './i18n';
import { useSession } from './store/authStore';
import { installSoundUnlock } from './lib/notificationSound';
import { forceResetScrollLock } from './lib/scrollLock';

const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const Home = lazy(() => import('./pages/Home'));
const TopStudentsPublic = lazy(() => import('./pages/TopStudentsPublic'));
const TopStudentsPrivate = lazy(() => import('./pages/TopStudentsPrivate'));
const TopStudentCertificate = lazy(() => import('./pages/TopStudentCertificate'));
const Courses = lazy(() => import('./pages/Courses'));
const CourseDetail = lazy(() => import('./pages/CourseDetail'));
const PublicLanding = lazy(() => import('./pages/PublicLanding'));
const PublicCatalog = lazy(() => import('./pages/PublicCatalog'));
const PublicCourseDetail = lazy(() => import('./pages/PublicCourseDetail'));
const LessonPlayer = lazy(() => import('./pages/LessonPlayer'));
const Exams = lazy(() => import('./pages/Exams'));
const ExamTake = lazy(() => import('./pages/ExamTake'));
const Notes = lazy(() => import('./pages/Notes'));
const CodeLab = lazy(() => import('./pages/CodeLab'));
const Profile = lazy(() => import('./pages/Profile'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'));
const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const AdminCourses = lazy(() => import('./pages/admin/CoursesAdmin'));
const AdminLessons = lazy(() => import('./pages/admin/LessonsAdmin'));
const AdminExams = lazy(() => import('./pages/admin/ExamsAdmin'));
const AdminEssayReviews = lazy(() => import('./pages/admin/EssayReviewsAdmin'));
const AdminNotes = lazy(() => import('./pages/admin/NotesAdmin'));
const AdminStudents = lazy(() => import('./pages/admin/StudentsAdmin'));
const AdminTopStudents = lazy(() => import('./pages/admin/TopStudentsAdmin'));
const AdminLeaderboard = lazy(() => import('./pages/admin/LeaderboardAdmin'));
const AdminSettings = lazy(() => import('./pages/admin/SettingsAdmin'));
const AdminSlider = lazy(() => import('./pages/admin/SliderAdmin'));

function PageLoader() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4">
      <div className="relative h-14 w-14">
        <div className="absolute inset-0 animate-spin rounded-full border-4 border-fire-500/25 border-t-fire-500" />
        <div className="absolute inset-0 m-auto h-7 w-7 animate-flame rounded-full bg-gradient-to-br from-fire-500 to-ember-500" />
      </div>
      <p className="text-sm text-gray-400">DR Code</p>
    </div>
  );
}

/**
 * روابط قديمة كانت تُبنى بصيغة `/lesson/:id` (مفرد) قبل أن يصبح المسار
 * `/lessons/:id`. نحافظ على الروابط المحفوظة عند الطلاب بدل صفحة 404.
 */
function LegacyLessonRedirect() {
  const { id } = useParams();
  const location = useLocation();
  return <Navigate to={`/lessons/${id ?? ''}${location.search}${location.hash}`} replace />;
}

/**
 * مسار واعٍ بالزائر: غير المسجّل يرى نسخة عامة قابلة للفهرسة،
 * والمسجّل يرى النسخة الكاملة خلف الاشتراك. ننتظر انتهاء الجلسة
 * قبل الحسم لتفادي وميض النسخة العامة للمستخدم المسجّل.
 */
function VisitorRoute({ children, publicPage }: { children: ReactNode; publicPage: ReactNode }) {
  const { user, loading } = useSession();
  if (loading) return <PageLoader />;
  if (!user) return <>{publicPage}</>;
  return (
    <ProtectedRoute>
      <SubscriberGate>{children}</SubscriberGate>
    </ProtectedRoute>
  );
}

function Shell() {
  const { t } = useLang();
  return (
    <ErrorBoundary>
      <div className="flex min-h-screen flex-col">
        <Navbar />
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
          <AnimatedRoutes />
        </main>
        <footer className="border-t border-fire-900/20 py-6 text-center text-sm text-gray-500 print:hidden">
          ⚡ DR Code — {t('footer.rights')} © {new Date().getFullYear()}
        </footer>
      </div>
    </ErrorBoundary>
  );
}

function AnimatedRoutes() {
  const location = useLocation();

  // شبكة أمان: لو بقي قفل تمرير "يتيم" بعد تغيير الصفحة (لا مودال ولا شاشة
  // إجراء ظاهرة في الـ DOM) نُرجِع الجسم لحالته الطبيعية. لا يمسّ أي قفل شرعي
  // لأن كل الأقفال الشرعية مصحوبة بعنصر dialog أو شاشة إجراء.
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (document.body.getAttribute('data-scroll-lock') !== 'true') return;
      if (document.querySelector('[role="dialog"], .action-overlay')) return;
      forceResetScrollLock();
    }, 700);
    return () => window.clearTimeout(id);
  }, [location.pathname]);

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.28, ease: 'easeOut' }}
      >
        <Routes location={location}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          {/* Public top students page - no auth required */}
          <Route path="/top-students" element={<PageErrorBoundary><TopStudentsPublic /></PageErrorBoundary>} />
          {/* Private top students page - requires auth + subscription */}
          <Route path="/top-students/me" element={<ProtectedRoute><SubscriberGate><TopStudentsPrivate /></SubscriberGate></ProtectedRoute>} />
          <Route path="/top-students/:id" element={<PageErrorBoundary><TopStudentCertificate /></PageErrorBoundary>} />
          <Route path="/" element={<VisitorRoute publicPage={<PageErrorBoundary><PublicLanding /></PageErrorBoundary>}><Home /></VisitorRoute>} />
          <Route path="/courses" element={<VisitorRoute publicPage={<PageErrorBoundary><PublicCatalog /></PageErrorBoundary>}><Courses /></VisitorRoute>} />
          <Route path="/courses/:id" element={<VisitorRoute publicPage={<PageErrorBoundary><PublicCourseDetail /></PageErrorBoundary>}><CourseDetail /></VisitorRoute>} />
          <Route path="/lesson/:id" element={<LegacyLessonRedirect />} />
          <Route path="/lessons/:id" element={<ProtectedRoute><SubscriberGate><LessonPlayer /></SubscriberGate></ProtectedRoute>} />
          <Route path="/exams" element={<ProtectedRoute><SubscriberGate><Exams /></SubscriberGate></ProtectedRoute>} />
          <Route path="/exams/:id" element={<ProtectedRoute><SubscriberGate><ExamTake /></SubscriberGate></ProtectedRoute>} />
          <Route path="/notes" element={<ProtectedRoute><SubscriberGate><Notes /></SubscriberGate></ProtectedRoute>} />
          <Route path="/codelab" element={<ProtectedRoute><SubscriberGate><CodeLab /></SubscriberGate></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><SubscriberGate><Profile /></SubscriberGate></ProtectedRoute>} />

          <Route path="/admin" element={<ProtectedRoute admin><AdminLayout /></ProtectedRoute>}>
            <Route index element={<AdminDashboard />} />
            <Route path="courses" element={<AdminCourses />} />
            <Route path="lessons" element={<AdminLessons />} />
            <Route path="exams" element={<AdminExams />} />
            <Route path="essay-reviews" element={<AdminEssayReviews />} />
            <Route path="notes" element={<AdminNotes />} />
            <Route path="students" element={<AdminStudents />} />
            <Route path="top-students" element={<AdminTopStudents />} />
            <Route path="slider" element={<AdminSlider />} />
            <Route path="leaderboard" element={<AdminLeaderboard />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function App() {
  // فتح قناة الصوت عند أول تفاعل حقيقي: شرط أساسي لتشغيل نغمة الإشعارات
  // لاحقاً بعد عمليات غير مرتبطة بتفاعل مباشر (مثل انتهاء رفع ملف).
  useEffect(() => {
    installSoundUnlock();
  }, []);

  return (
    <Suspense fallback={<PageLoader />}>
      <Shell />
      <InstallPrompt />
      <NotificationPrompt />
      <UploadNotifications />
    </Suspense>
  );
}