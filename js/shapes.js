/**
ViTANEURO · Shapes
Генератор каркасных 3D-фигур (только рёбра, без заполнения граней)
Каждая функция возвращает { vertices: [[x,y,z],...], edges: [[i,j],...] }
*/
(function (global) {
  'use strict';

  const Shapes = {

    // 1. Геодезическая сфера (на основе икосаэдра с подразбиением)
    sphere: function(detail = 3) {
      const vertices = [];
      const edges = [];
      const t = (1 + Math.sqrt(5)) / 2;
      
      // Начальные вершины икосаэдра
      const base = [
        [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
        [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
        [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
      ];
      
      // Нормализация и добавление вершин
      base.forEach(v => {
        const len = Math.sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]);
        vertices.push([v[0]/len, v[1]/len, v[2]/len]);
      });
      
      // Рёбра икосаэдра (30 рёбер)
      const edgePairs = [
        [0,11],[0,5],[0,1],[0,7],[0,10],
        [3,9],[3,4],[3,2],[3,8],[3,10],
        [1,5],[1,9],[1,8],[1,7],
        [5,11],[5,4],[5,9],
        [11,2],[11,10],[11,4],
        [2,10],[2,8],[2,7],[2,4],
        [7,8],[7,10],[8,9],[9,4],[10,8]
      ];
      
      // Подразбиение для детализации
      const midCache = {};
      const getMid = (i, j) => {
        const key = Math.min(i,j) + '-' + Math.max(i,j);
        if (midCache[key] !== undefined) return midCache[key];
        const v1 = vertices[i], v2 = vertices[j];
        const mid = [(v1[0]+v2[0])/2, (v1[1]+v2[1])/2, (v1[2]+v2[2])/2];
        const len = Math.sqrt(mid[0]*mid[0] + mid[1]*mid[1] + mid[2]*mid[2]);
        vertices.push([mid[0]/len, mid[1]/len, mid[2]/len]);
        midCache[key] = vertices.length - 1;
        return vertices.length - 1;
      };
      
      let currentEdges = [...edgePairs];
      for (let d = 0; d < detail; d++) {
        const newEdges = [];
        currentEdges.forEach(([i, j]) => {
          const a = getMid(i, j);
          newEdges.push([i, a], [a, j]);
        });
        currentEdges = newEdges;
      }
      
      return { vertices, edges: currentEdges };
    },

    // 2. Октаэдр (кристалл для Focus)
    octahedron: function() {
      const vertices = [
        [0, 1, 0],   // верх
        [1, 0, 0],   // право
        [0, 0, 1],   // перед
        [-1, 0, 0],  // лево
        [0, 0, -1],  // зад
        [0, -1, 0]   // низ
      ];
      
      const edges = [
        [0,1],[0,2],[0,3],[0,4],  // верхняя пирамида
        [5,1],[5,2],[5,3],[5,4],  // нижняя пирамида
        [1,2],[2,3],[3,4],[4,1]   // средний квадрат
      ];
      
      return { vertices, edges };
    },

    // 3. Тор (бублик для Calm)
    torus: function(R = 1, r = 0.4, segments = 24, tubes = 16) {
      const vertices = [];
      const edges = [];
      
      // Генерация вершин
      for (let i = 0; i < segments; i++) {
        const theta = (i / segments) * Math.PI * 2;
        for (let j = 0; j < tubes; j++) {
          const phi = (j / tubes) * Math.PI * 2;
          const x = (R + r * Math.cos(phi)) * Math.cos(theta);
          const y = r * Math.sin(phi);
          const z = (R + r * Math.cos(phi)) * Math.sin(theta);
          vertices.push([x, y, z]);
        }
      }
      
      // Соединение рёбрами
      for (let i = 0; i < segments; i++) {
        for (let j = 0; j < tubes; j++) {
          const curr = i * tubes + j;
          const nextSeg = ((i + 1) % segments) * tubes + j;
          const nextTube = i * tubes + (j + 1) % tubes;
          edges.push([curr, nextSeg]);
          edges.push([curr, nextTube]);
        }
      }
      
      return { vertices, edges };
    },

    // 4. Спираль (раковина/луна для Flow/Sleep)
    spiral: function(turns = 3, points = 120, radius = 1.5) {
      const vertices = [];
      const edges = [];
      
      for (let i = 0; i < points; i++) {
        const t = (i / points) * turns * Math.PI * 2;
        const r = radius * (1 - i / points * 0.7); // сужение к центру
        const x = r * Math.cos(t);
        const y = (i / points - 0.5) * 2; // высота
        const z = r * Math.sin(t);
        vertices.push([x, y, z]);
      }
      
      // Соединение последовательных точек
      for (let i = 0; i < points - 1; i++) {
        edges.push([i, i + 1]);
      }
      
      // Добавление поперечных рёбер для объёма (каждые 12 точек)
      for (let i = 0; i < points - 12; i += 12) {
        edges.push([i, i + 12]);
      }
      
      return { vertices, edges };
    },

    // 5. Звёздчатый многогранник (для Wake)
    starPolyhedron: function() {
      const vertices = [];
      const edges = [];
      
      // Основа - икосаэдр (внутренние точки)
      const t = (1 + Math.sqrt(5)) / 2;
      const base = [
        [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
        [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
        [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
      ];
      
      // Нормализация внутренних точек (масштаб 0.6)
      base.forEach(v => {
        const len = Math.sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]);
        vertices.push([v[0]/len * 0.6, v[1]/len * 0.6, v[2]/len * 0.6]);
      });
      
      // Звёздчатые выступы (удлинённые вершины, масштаб 1.4)
      base.forEach(v => {
        const len = Math.sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]);
        vertices.push([v[0]/len * 1.4, v[1]/len * 1.4, v[2]/len * 1.4]);
      });
      
      // Рёбра от основы к звёздам (12 лучей)
      for (let i = 0; i < 12; i++) {
        edges.push([i, i + 12]);
      }
      
      // Рёбра между звёздами (соединение ближайших)
      const starEdges = [
        [12,13],[13,17],[17,16],[16,12],
        [14,15],[15,19],[19,18],[18,14],
        [12,14],[13,15],[16,18],[17,19],
        [12,18],[13,19],[14,16],[15,17]
      ];
      edges.push(...starEdges);
      
      return { vertices, edges };
    }
  };

  // Экспорт для использования в visualizer.js
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Shapes;
  } else {
    global.Shapes = Shapes;
  }

})(typeof window !== 'undefined' ? window : this);
