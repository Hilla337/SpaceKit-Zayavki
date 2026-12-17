import test from 'node:test';
import assert from 'node:assert/strict';
import { CatalogIndex, confident, tokens } from '../src/matcher.js';

const names = [
  'Штукатурка гипсовая Knauf Ротбанд 30 кг',
  'Шпаклевка Knauf Ротбанд Паста финишная 5 кг',
  'Штукатурка гипсовая Волма Слой 30 кг',
  'Гипсокартон Knauf 2500х1200х12,5 мм',
  'Гипсокартон Knauf 2500х1200х9,5 мм',
  'Профиль потолочный Knauf 60х27 мм 3 м 0,60 мм',
  'Профиль потолочный направляющий Knauf 28х27 мм 3 м 0,60 мм',
  'Клей для плитки Ceresit CM 11 серый 25 кг',
  'Кран шаровой Valtec 1/2 ВР(г) х 1/2 ВР(г) бабочка',
  'Кран шаровой Valtec 1/2 НР(ш) х 1/2 ВР(г) бабочка',
];
const ix = new CatalogIndex(names.map((name, id) => ({ id, name, price: 100 + id, stock: null })));
const top = (q: string) => ix.suggest(q)[0]?.name;

test('слова: ё, запятая в числе, «х» в размерах и части размера', () => {
  assert.deepEqual(tokens('Гипсокартон 2500х1200х12,5'), ['gipsokarton', '2500x1200x12.5', '2500', '1200', '12.5']);
  assert.deepEqual(tokens('ГКЛ Кнауф'), tokens('гипсокартон knauf'));
  assert.deepEqual(tokens('пп 60х27').slice(0, 2), tokens('профиль потолочный'));
});

test('находит товар по тому, как пишут прорабы', () => {
  assert.equal(top('ротбанд 30кг'), names[0]);
  assert.equal(top('Волма слой'), names[2]);
  assert.equal(top('гкл кнауф 12.5'), names[3]);
  assert.equal(top('пп 60х27'), names[5]);
  assert.equal(top('пн 28/27'.replace('/', 'х')), names[6]);
  assert.equal(top('клей церезит см 11'), names[7]);
});

test('подбирает сам только явного победителя', () => {
  assert.equal(confident(ix.suggest('ротбанд 30 кг')), true);
  assert.equal(confident(ix.suggest('Штукатурка гипсовая Волма Слой 30 кг')), true);
  assert.equal(confident(ix.suggest('кран вальтек 1/2')), false); // два крана — решает менеджер
  assert.equal(confident(ix.suggest('гвозди')), false); // нет в каталоге
  assert.deepEqual(ix.suggest('шт'), []);
});

test('транслит, опечатки и ссылки магазинов', () => {
  assert.equal(top('Rotband 30'), names[0]);
  assert.equal(top('shtukaturka gipsovaya knauf rotband 30 kg'), names[0]);
  assert.equal(top('ротбант 30'), names[0]); // опечатка
  assert.equal(top('гипсакартон 12,5'), names[3]);
  assert.equal(confident(ix.suggest('ротбант 30')), false); // по опечатке сам не подбирает
});

test('поиск: автоматы по характеристике и току, слова через точку, приблизительное начало слова', () => {
  const names = ['Автоматический выключатель ABB SH201 B10 1P 6кА', 'Автоматический выключатель ABB SH201 C10 1P', 'Автоматический выключатель ABB SH201 B16',
    'Выключатель автоматический IEK ВА47-29 С16 1P', 'Крюк для вязки арматуры Stayer автоматический', 'Выключатель одноклавишный Legrand Valena белый'];
  const ix = new CatalogIndex(names.map((name, id) => ({ id, name, price: 1, stock: 1 })));
  const first = (q: string) => names[ix.search(q, 5)[0]!];
  assert.equal(first('Автомат.выключатель ABB SH201 10Авб'), names[0]);
  assert.equal(first('sh201 c10'), names[1]);
  assert.equal(first('автомат иек с16'), names[3]); // кириллическая «С16» = латинская C16
  assert.equal(first('выключатель в10'), names[0]);
  assert.ok(ix.search('автомат', 10).length >= 5);
  assert.deepEqual(tokens('10А тип С').slice(0, 2), ['10', 'c10']);
});
