-- =====================================================================
-- DR Code Game — 005: atomic answer submission
-- All coin/xp/streak changes and the anti-farm log happen in one
-- transaction, so parallel requests cannot double-award.
-- =====================================================================

create or replace function game.submit_answer(
  p_profile uuid,
  p_question uuid,
  p_choice int
)
returns jsonb
language plpgsql
security definer
set search_path = game, public
as $$
declare
  v_correct int;
  v_expl text;
  v_diff text;
  v_coins int;
  v_xp int;
  v_streak int;
  v_level int;
  v_base int;
  v_bonus int := 0;
  v_award int := 0;
  v_ok boolean;
begin
  if p_choice is null or p_choice < 0 or p_choice > 3 then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;

  select correct_index, explanation_ar, difficulty
    into v_correct, v_expl, v_diff
  from game.questions
  where id = p_question and is_active;

  if v_correct is null then
    return jsonb_build_object('ok', false, 'error', 'question_missing');
  end if;

  if exists (
    select 1 from game.answer_log
    where profile_id = p_profile
      and question_id = p_question
      and at > now() - interval '12 hours'
  ) then
    return jsonb_build_object(
      'ok', false,
      'error', 'cooldown',
      'explanation', coalesce(v_expl, '')
    );
  end if;

  select coins, xp, streak
    into v_coins, v_xp, v_streak
  from game.profiles
  where id = p_profile
  for update;

  if v_coins is null then
    return jsonb_build_object('ok', false, 'error', 'profile_missing');
  end if;

  v_ok := (p_choice = v_correct);

  if v_ok then
    v_base := case v_diff
      when 'easy' then 10
      when 'hard' then 25
      else 15
    end;
    v_streak := coalesce(v_streak, 0) + 1;
    if v_streak % 5 = 0 then
      v_bonus := 50;
    end if;
    v_award := v_base + v_bonus;
    v_coins := coalesce(v_coins, 0) + v_award;
    v_xp := coalesce(v_xp, 0) + 10;
  else
    v_streak := 0;
    v_xp := coalesce(v_xp, 0);
  end if;

  v_level := floor(v_xp / 500.0)::int + 1;

  update game.profiles
     set coins = v_coins,
         total_earned = total_earned + v_award,
         xp = v_xp,
         level = v_level,
         streak = v_streak,
         last_seen = now()
   where id = p_profile;

  insert into game.answer_log (profile_id, question_id, correct, coins)
  values (p_profile, p_question, v_ok, v_award);

  return jsonb_build_object(
    'ok', true,
    'correct', v_ok,
    'coins', v_award,
    'bonus', v_bonus,
    'streak', v_streak,
    'explanation', coalesce(v_expl, ''),
    'totalCoins', v_coins,
    'level', v_level
  );
end;
$$;

revoke execute on function game.submit_answer(uuid, uuid, int) from public, anon, authenticated;
grant execute on function game.submit_answer(uuid, uuid, int) to service_role;
