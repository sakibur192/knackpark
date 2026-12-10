// Everything served on a store's own domain: /admin (dashboard) + the storefront.
const express = require('express');
const r = express.Router();
r.use('/admin', require('./admin'));
r.use(require('./store'));
module.exports = r;
