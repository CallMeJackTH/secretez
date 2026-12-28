-- Secretez: five base spins, with the fifth spin guaranteed to be 1 baht.
update public.career_reward_settings
set wheel_prizes = coalesce(wheel_prizes, '[]'::jsonb) || '[ "1 บาท" ]'::jsonb,
    wheel_prize_weights = coalesce(wheel_prize_weights, '[]'::jsonb) || '[1]'::jsonb
where id = true
  and not (coalesce(wheel_prizes, '[]'::jsonb) @> '["1 บาท"]'::jsonb);

create or replace function public.consume_career_spin(p_assessment_id uuid, p_spin_id uuid)
returns jsonb language plpgsql set search_path to '' as $function$
declare
  assessment public.career_assessments%rowtype;
  settings public.career_reward_settings%rowtype;
  existing_spin jsonb;
  prize_index integer;
  prize_name text;
  spin_limit integer;
  prize_count integer;
  total_weight numeric := 0;
  random_weight numeric;
  running_weight numeric := 0;
  current_weight numeric;
  i integer;
begin
  select * into assessment from public.career_assessments where id = p_assessment_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'assessment_not_found'); end if;
  if assessment.wheel_unlocked_at is null then return jsonb_build_object('ok', false, 'error', 'wheel_locked'); end if;
  select * into settings from public.career_reward_settings where id = true;
  if not found or jsonb_typeof(settings.wheel_prizes) <> 'array' or jsonb_array_length(settings.wheel_prizes) = 0 then
    return jsonb_build_object('ok', false, 'error', 'wheel_not_configured');
  end if;
  select item into existing_spin from jsonb_array_elements(coalesce(assessment.wheel_spin_history, '[]'::jsonb)) item
  where item->>'spin_id' = p_spin_id::text limit 1;
  if existing_spin is not null then
    return jsonb_build_object('ok', true, 'prize', existing_spin->>'prize',
      'prizeIndex', (existing_spin->>'prize_index')::integer, 'spinCount', assessment.wheel_spins_used,
      'spinsRemaining', greatest(0, 5 + assessment.wheel_bonus_spins - assessment.wheel_spins_used), 'replayed', true);
  end if;
  spin_limit := 5 + assessment.wheel_bonus_spins;
  if assessment.wheel_spins_used >= spin_limit then return jsonb_build_object('ok', false, 'error', 'no_spins_remaining'); end if;
  prize_count := jsonb_array_length(settings.wheel_prizes);
  if assessment.wheel_spins_used = 4 then
    prize_index := -1;
    for i in 0..prize_count - 1 loop
      if settings.wheel_prizes ->> i = '1 บาท' then prize_index := i; exit; end if;
    end loop;
    if prize_index < 0 then return jsonb_build_object('ok', false, 'error', 'final_prize_not_configured'); end if;
  else
    for i in 0..prize_count - 1 loop
      current_weight := greatest(0, coalesce((settings.wheel_prize_weights->>i)::numeric, 0));
      total_weight := total_weight + current_weight;
    end loop;
    if total_weight <= 0 then
      total_weight := prize_count;
      random_weight := random() * total_weight;
      prize_index := least(prize_count - 1, floor(random_weight)::integer);
    else
      random_weight := random() * total_weight;
      prize_index := prize_count - 1;
      for i in 0..prize_count - 1 loop
        current_weight := greatest(0, coalesce((settings.wheel_prize_weights->>i)::numeric, 0));
        running_weight := running_weight + current_weight;
        if random_weight < running_weight then prize_index := i; exit; end if;
      end loop;
    end if;
  end if;
  prize_name := settings.wheel_prizes ->> prize_index;
  update public.career_assessments
  set wheel_spins_used = wheel_spins_used + 1,
      wheel_spin_history = coalesce(wheel_spin_history, '[]'::jsonb) ||
        jsonb_build_array(jsonb_build_object('spin_id', p_spin_id::text, 'prize', prize_name,
          'prize_index', prize_index, 'spun_at', now()))
  where id = p_assessment_id returning * into assessment;
  return jsonb_build_object('ok', true, 'prize', prize_name, 'prizeIndex', prize_index,
    'spinCount', assessment.wheel_spins_used,
    'spinsRemaining', greatest(0, 5 + assessment.wheel_bonus_spins - assessment.wheel_spins_used), 'replayed', false);
end;
$function$;