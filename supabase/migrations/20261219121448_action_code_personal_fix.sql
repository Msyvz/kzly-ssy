create or replace function app.action_code() returns trigger language plpgsql security definer set search_path to '' as $function$
declare parent text;
begin
  if new.ref_code is null then
    if new.work_item_id is not null then
      perform pg_advisory_xact_lock(hashtext('ssy_act_' || new.work_item_id::text));
      select ref_code into parent from public.work_items where id = new.work_item_id;
      select coalesce(max(ref_seq), 0) + 1 into new.ref_seq from public.actions where work_item_id = new.work_item_id;
      new.ref_code := parent || '[A' || lpad(new.ref_seq::text, 3, '0') || ']';
      while exists (select 1 from public.actions where ref_code = new.ref_code) loop
        new.ref_seq := new.ref_seq + 1;
        new.ref_code := parent || '[A' || lpad(new.ref_seq::text, 3, '0') || ']';
      end loop;
    else
      perform pg_advisory_xact_lock(hashtext('ssy_act_personal'));
      -- sonradan bir kayda bağlanan kişisel aksiyonlar numarasını korur; onları da say
      select greatest(coalesce((select max(ref_seq) from public.actions where work_item_id is null), 0),
                      coalesce((select max(substring(ref_code from 7)::int) from public.actions where ref_code ~ '^SSY-A-[0-9]+$'), 0)) + 1
        into new.ref_seq;
      new.ref_code := 'SSY-A-' || lpad(new.ref_seq::text, 4, '0');
    end if;
  end if;
  return new;
end $function$;
