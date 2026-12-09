/**
 * LinkLoop on-device journal storage (round 2).
 *
 * Notes, the sensor start date, and the display-unit preference live
 * only on this device (AsyncStorage), the same pattern StrideLoop's
 * shoe tracker uses. Nothing here is sent to the server.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

var NOTES_KEY = 'linkloop:journalNotes:v1';
var SENSOR_KEY = 'linkloop:sensorStart:v1';
var UNIT_KEY = 'linkloop:displayUnit:v1';

export async function loadNotes() {
  try {
    var raw = await AsyncStorage.getItem(NOTES_KEY);
    var arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

export async function saveNotes(notes) {
  try { await AsyncStorage.setItem(NOTES_KEY, JSON.stringify(notes || [])); } catch (e) {}
}

export async function addNote(note) {
  if (!note) return loadNotes();
  var notes = await loadNotes();
  notes.push(note);
  await saveNotes(notes);
  return notes;
}

export async function deleteNote(id) {
  var notes = await loadNotes();
  notes = notes.filter(function (n) { return n.id !== id; });
  await saveNotes(notes);
  return notes;
}

export async function loadSensorStart() {
  try {
    var raw = await AsyncStorage.getItem(SENSOR_KEY);
    return raw || null;
  } catch (e) {
    return null;
  }
}

export async function saveSensorStart(isoString) {
  try { await AsyncStorage.setItem(SENSOR_KEY, isoString); } catch (e) {}
}

export async function clearSensorStart() {
  try { await AsyncStorage.removeItem(SENSOR_KEY); } catch (e) {}
}

export async function loadDisplayUnit() {
  try {
    var raw = await AsyncStorage.getItem(UNIT_KEY);
    return raw === 'mmol' || raw === 'mgdl' ? raw : null;
  } catch (e) {
    return null;
  }
}

export async function saveDisplayUnit(unit) {
  try { await AsyncStorage.setItem(UNIT_KEY, unit === 'mmol' ? 'mmol' : 'mgdl'); } catch (e) {}
}

export default {
  loadNotes: loadNotes,
  saveNotes: saveNotes,
  addNote: addNote,
  deleteNote: deleteNote,
  loadSensorStart: loadSensorStart,
  saveSensorStart: saveSensorStart,
  clearSensorStart: clearSensorStart,
  loadDisplayUnit: loadDisplayUnit,
  saveDisplayUnit: saveDisplayUnit,
};
