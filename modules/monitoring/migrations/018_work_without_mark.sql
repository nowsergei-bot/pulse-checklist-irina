-- Работа без отметки у вида с отметкой (задание Иры 08.12: 9 класс в «Модуле 2», формат ОГЭ).
-- У такой работы нет шкалы (scale_id пусто): считаются только балл и процент, как в пробном ЕГЭ.
-- Выбирает data_admin в форме работы: «Шкала отметок: без отметки». Остальные работы вида по-прежнему со шкалой.
-- Вид работы без отметки (пробный ЕГЭ, миграция 012) шкалу иметь не может, как и раньше.

CREATE OR REPLACE FUNCTION monitoring.check_work_scale() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
 type_graded boolean;
BEGIN
 SELECT graded INTO type_graded FROM monitoring.assessment_types WHERE id = NEW.type_id;
 IF NOT type_graded AND NEW.scale_id IS NOT NULL THEN
  RAISE EXCEPTION 'У этого вида работы нет отметки, шкала не нужна.' USING ERRCODE = 'check_violation';
 END IF;
 RETURN NEW;
END $$;
