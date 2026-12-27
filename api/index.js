// Vercel Serverless entry point for https://chotdon.vercel.app
process.env.LIVEPOS_DATA_DIR = '/tmp/livepos-k80-data';

const { createApp } = require('../server');
const { app } = createApp(3000);

module.exports = app;
